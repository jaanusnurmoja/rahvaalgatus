// Signing public letters with an Estonian eID (ID-card, Mobile-ID, Smart-ID).
//
// Follows the same protocol as signing initiatives so the shared EidView
// works unchanged. Differences:
// - Signing requires access to the letter (enforced by the parent router).
// - The signer's names are stored from their signing certificate to be listed
//   publicly under the letter.
// - Signatures can only be added while the letter is in the sign phase.
//   Signatures still finalizing when the letter gets published are rejected.
var _ = require("root/lib/underscore")
var Asic = require("undersign/lib/asic")
var DateFns = require("date-fns")
var MediaType = require("medium-type")
var Certificate = require("undersign/lib/certificate")
var {Router} = require("express")
var HttpError = require("standard-http-error")
var PublicLetter = require("root/lib/public_letter")
var ResponseTypeMiddeware =
	require("root/lib/middleware/response_type_middleware")
var {MobileIdError} = require("undersign/lib/mobile_id")
var {SmartIdError} = require("undersign/lib/smart_id")
var InitiativeSignatures =
	require("root/controllers/initiatives/signatures_controller")
var Config = require("root").config
var next = require("co-next")
var co = require("co")
var sql = require("sqlate")
var dispose = require("content-disposition")
var {serializeRefreshHeader} = require("root/lib/http")
var {getCertificatePersonalId} = require("root/lib/certificate")
var {getCertificatePersonNames} = require("root/lib/certificate")
var {validateSigningCertificate} = require("root/lib/certificate")
var lettersDb = require("root/db/public_letters_db")
var signaturesDb = require("root/db/public_letter_signatures_db")
var signablesDb = require("root/db/public_letter_signables_db")
var {mobileId} = require("root")
var {smartId} = require("root")
var {logger} = require("root")
var {hades} = require("root")
var parseBody = require("body-parser").raw
var {SIGNABLE_TYPE} = InitiativeSignatures
var {handleEidError} = InitiativeSignatures
var {reinstantiateError} = InitiativeSignatures
var {parseSignatureAttrs} = InitiativeSignatures
var {hasSignatureType} = InitiativeSignatures
var {serializeVerificationCode} = InitiativeSignatures
var {waitForMobileIdSession} = InitiativeSignatures
var {waitForSmartIdSession} = InitiativeSignatures
var {ENV} = process.env
var SIGNABLE_PATH = "public-letter.html"
var SIGN_RATE = 5
var SIGN_RATE_IN_MINUTES = 30
var MIN_AGE = Config.publicLetterMinAge == null ? 16 : Config.publicLetterMinAge
exports.pathToSignature = pathToSignature

exports.router = Router({mergeParams: true})
exports.router.use(parseBody({type: hasSignatureType}))

exports.router.post("/",
	new ResponseTypeMiddeware([
		"text/html",
		"application/json",
		"application/x-empty",
		SIGNABLE_TYPE
	].map(MediaType)),
	next(function*(req, res) {
	var {t} = req
	var {letter} = req
	var err, signable

	var {
		method,
		personalId: untrustedPersonalId,
		phoneNumber
	} = parseSignatureAttrs(req, req.body)

	if (letter.phase == "edit")
		throw new HttpError(405, "Signing Not Yet Started", {
			description: t("public_letters.errors.signing_not_started")
		})

	if (letter.phase != "sign") throw new HttpError(405, "Signing Ended", {
		description: t("public_letters.errors.signing_ended")
	})

	switch (method) {
		case "id-card": {
			if (res.contentType.name != SIGNABLE_TYPE) throw new HttpError(406)

			let cert = Certificate.parse(req.body)
			if (err = validateSigningCertificate(t, cert)) throw err

			let [country, personalId] = getCertificatePersonalId(cert)
			if (err = validateAge(t, personalId)) throw err

			signable = signablesDb.create({
				letter_id: letter.id,
				country: country,
				personal_id: personalId,
				method: "id-card",
				xades: newXades(cert, letter),
				created_at: new Date,
				updated_at: new Date
			})

			logSigning(req, "public-letter-signature-start", signable)

			res.setHeader("Location", req.baseUrl + "/" + pathToSignature(signable))
			res.setHeader("Content-Type", SIGNABLE_TYPE)
			res.statusCode = 202
			res.statusMessage = "Signing with ID-card"
			return void res.end(signable.xades.signableHash)
		}

		case "mobile-id": {
			if (untrustedPersonalId == null)
				throw new HttpError(422, "Invalid Personal Id", {
					description: t("eid_view.errors.invalid_personal_id")
				})

			if (err = validateAge(t, untrustedPersonalId)) throw err
			if (err = rateLimitSigning(t, untrustedPersonalId)) throw err

			let cert = yield mobileId.certificate(phoneNumber, untrustedPersonalId)
			if (err = validateSigningCertificate(t, cert)) throw err

			let [country, personalId] = getCertificatePersonalId(cert)
			let xades = newXades(cert, letter)

			// The Mobile-ID API returns any signing errors only when its status is
			// queried, not when signing is initiated.
			let session = yield mobileId.sign(
				phoneNumber,
				personalId,
				xades.signableHash
			)

			signable = signablesDb.create({
				letter_id: letter.id,
				country: country,
				personal_id: personalId,
				method: "mobile-id",
				xades,
				eid_session: session,
				created_at: new Date,
				updated_at: new Date
			})

			logSigning(req, "public-letter-signature-start", signable)
			res.statusMessage = "Signing with Mobile-ID"
			co(waitForMobileIdSignature(req, signable, session))
			break
		}

		case "smart-id": {
			if (untrustedPersonalId == null)
				throw new HttpError(422, "Invalid Personal Id", {
					description: t("eid_view.errors.invalid_personal_id")
				})

			if (err = validateAge(t, untrustedPersonalId)) throw err
			if (err = rateLimitSigning(t, untrustedPersonalId)) throw err

			let cert = yield smartId.certificate("PNOEE-" + untrustedPersonalId)
			cert = yield waitForSmartIdSession(90, cert)
			if (cert == null) throw new SmartIdError("TIMEOUT")
			if (err = validateSigningCertificate(t, cert)) throw err

			let [country, personalId] = getCertificatePersonalId(cert)
			let xades = newXades(cert, letter)

			// The Smart-ID API returns any signing errors only when its status is
			// queried, not when signing is initiated.
			let session = yield smartId.sign(cert, xades.signableHash)

			signable = signablesDb.create({
				letter_id: letter.id,
				country: country,
				personal_id: personalId,
				method: "smart-id",
				xades,
				eid_session: session,
				created_at: new Date,
				updated_at: new Date
			})

			logSigning(req, "public-letter-signature-start", signable)
			res.statusMessage = "Signing with Smart-ID"
			co(waitForSmartIdSignature(req, signable, session))
			break
		}

		default: throw new HttpError(422, "Unknown Signing Method")
	}

	res.statusCode = 202

	var waitUrl = serializeWaitPath(req, res, signable)
	res.setHeader("Refresh", serializeRefreshHeader(3, waitUrl))
	var verificationCode = serializeVerificationCode(signable)
	res.setHeader("X-Verification-Code", verificationCode)

	switch (res.contentType.name) {
		case "application/json":
		case "application/x-empty": return void res.end()

		default: res.render("public_letters/signatures/creating_page.jsx", {
			method,
			verificationCode
		})
	}
}), handleEidError)

exports.router.use("/:personalId", function(req, _res, next) {
	var {letter} = req
	var [country, personalId] = parseSignatureId(req.params.personalId)
	var token = req.token = Buffer.from(req.query.token || "", "hex")
	req.country = country
	req.personalId = personalId

	// NOTE: Don't differentiate between non-existent signatures and invalid
	// tokens in the error response.
	req.signature = signaturesDb.read(sql`
		SELECT * FROM public_letter_signatures
		WHERE letter_id = ${letter.id}
		AND country = ${country}
		AND personal_id = ${personalId}
		AND token = ${token}
	`)

	next()
})

exports.router.get("/:personalId",
	new ResponseTypeMiddeware([
		"text/html",
		"application/vnd.etsi.asic-e+zip",
		"application/json"
	].map(MediaType)),
	next(function*(req, res) {
	var {letter} = req
	var {signature} = req

	switch (res.contentType.name) {
		case "text/html":
		case "application/json":
			var signable
			var isAjax = res.contentType.name == "application/json"
			var MAX_WAIT_MS = 120 * 1000

			if (signature == null) {
				while (true) {
					signable = signablesDb.read(sql`
						SELECT method, error, created_at, timestamped
						FROM public_letter_signables
						WHERE token = ${req.token}
					`)

					if (signable == null) throw letter.phase == "published"
						? new HttpError(405, "Signing Ended", {
							description: req.t("public_letters.errors.signing_ended")
						})
						: new HttpError(404, "Signature Not Found")

					if (signable.error) throw reinstantiateError(signable.error)
					if (signable.timestamped) break

					var timedout = signable.created_at <= Date.now() - MAX_WAIT_MS

					switch (signable.method) {
						case "mobile-id":
							if (timedout) throw new MobileIdError("TIMEOUT"); break

						case "smart-id":
							if (timedout) throw new SmartIdError("TIMEOUT"); break

						default: throw new HttpError(409, "Cannot Wait for ID-card")
					}

					if (isAjax) yield _.sleep(ENV == "test" ? 50 : 500); else break
				}

				if (signable.timestamped) signature = signaturesDb.read(sql`
					SELECT * FROM public_letter_signatures WHERE token = ${req.token}
				`)

				if (signature == null) signable = signablesDb.read(sql`
					SELECT * FROM public_letter_signables WHERE token = ${req.token}
				`)

				// Unfinished signing attempts are cleared when the letter gets
				// published.
				if (signature == null && signable == null)
					throw letter.phase == "published"
						? new HttpError(405, "Signing Ended", {
							description: req.t("public_letters.errors.signing_ended")
						})
						: new HttpError(404, "Signature Not Found")
			}

			if (signature) {
				res.statusMessage =
					signature.method == "mobile-id" ? "Signed with Mobile-ID" :
					signature.method == "smart-id" ? "Signed with Smart-ID" :
					"Signed"

				switch (res.contentType.name) {
					case "application/json":
						res.setHeader("Location", PublicLetter.slugPath(letter))
						return void res.json({state: "DONE"})

					default:
						res.flash("signatureToken", req.token.toString("hex"))
						res.redirect(303, PublicLetter.slugPath(letter))
				}
			}
			else {
				res.statusCode = 202

				res.statusMessage =
					signable.method == "mobile-id" ? "Waiting for Mobile-ID" :
					signable.method == "smart-id" ? "Waiting for Smart-ID" :
					"Waiting"

				var waitUrl = serializeWaitPath(req, res, signable)
				res.setHeader("Refresh", serializeRefreshHeader(2, waitUrl))
				var verificationCode = serializeVerificationCode(signable)
				res.setHeader("X-Verification-Code", verificationCode)

				switch (res.contentType.name) {
					case "application/json": return void res.json({state: "PENDING"})

					default: res.render("public_letters/signatures/creating_page.jsx", {
						method: signable.method,
						verificationCode
					})
				}
			}
			break

		case "application/vnd.etsi.asic-e+zip":
			if (signature == null) throw new HttpError(404, "Signature Not Found")
			if (letter.text == null) throw new HttpError(409, "Letter Text Missing")

			var asic = new Asic
			res.setHeader("Content-Type", asic.type)
			res.setHeader("Content-Disposition",
				dispose("public-letter-signature.asice", "attachment"))
			asic.pipe(res)
			asic.addSignature(signature.xades)
			asic.add(SIGNABLE_PATH, letter.text, letter.text_type)
			asic.end()
			break

		default: throw new HttpError(406)
	}
}), handleEidError)

exports.router.put("/:personalId",
	new ResponseTypeMiddeware([
		"text/html",
		"application/x-empty"
	].map(MediaType)),
	next(function*(req, res) {
	var {t} = req
	var {letter} = req
	var {signature} = req

	if (letter.phase != "sign") throw new HttpError(405, "Signing Ended", {
		description: t("public_letters.errors.signing_ended")
	})

	switch (req.contentType && req.contentType.name) {
		case "application/vnd.rahvaalgatus.signature":
			if (signature) throw new HttpError(409, "Already Signed")

			var signable = signablesDb.read(sql`
				SELECT * FROM public_letter_signables
				WHERE letter_id = ${letter.id}
				AND token = ${req.token}
			`)

			if (signable == null) throw new HttpError(404, "Signature Not Found")

			var {xades} = signable

			if (!xades.certificate.hasSigned(xades.signable, req.body))
				throw new HttpError(409, "Invalid Signature", {
					description: t("eid_view.id_card_errors.sign_invalid_signature")
				})

			yield finalizeSignable(req, signable, req.body)

			res.statusMessage = "Signed with ID-card"
			res.flash("signatureToken", req.token.toString("hex"))
			res.setHeader("Location", PublicLetter.slugPath(letter))

			switch (res.contentType.name) {
				case "application/x-empty": return void res.status(204).end()
				default: return void res.status(303).end()
			}

		default: throw new HttpError(415)
	}
}))

exports.router.delete("/:personalId", function(req, res) {
	var {letter} = req
	var {signature} = req
	if (signature == null) throw new HttpError(404, "Signature Not Found")

	if (letter.phase != "sign")
		throw new HttpError(405, "Cannot Delete Signature as Signing Ended", {
			description: req.t("public_letters.errors.signature_not_revoked")
		})

	signaturesDb.delete(signature)

	logger.info({
		request_id: req.headers["request-id"],
		event: "public-letter-signature-deleted",
		public_letter_id: letter.id,
		signature_id: signature.id
	})

	res.statusMessage = "Signature Deleted"
	res.flash("notice", req.t("public_letters.flash.signature_revoked"))
	res.redirect(303, PublicLetter.slugPath(letter))
})

function newXades(cert, letter) {
	return hades.new(cert, [{
		path: SIGNABLE_PATH,
		type: letter.text_type,
		hash: letter.text_sha256
	}])
}

function* waitForMobileIdSignature(req, signable, session) {
	try {
		var {xades} = signable
		var sig = yield waitForMobileIdSession(120, session)
		if (sig == null) throw new MobileIdError("TIMEOUT")

		if (!xades.certificate.hasSigned(xades.signable, sig))
			throw new MobileIdError("INVALID_SIGNATURE")

		yield finalizeSignable(req, signable, sig)
	}
	catch (ex) {
		logSigning(req, "public-letter-signature-error", signable, ex)
		signablesDb.update(signable, {error: ex, updated_at: new Date})
	}
}

function* waitForSmartIdSignature(req, signable, session) {
	try {
		var {xades} = signable
		var [_cert, sig] = (yield waitForSmartIdSession(120, session)) || []
		if (sig == null) throw new SmartIdError("TIMEOUT")

		if (!xades.certificate.hasSigned(xades.signable, sig))
			throw new SmartIdError("INVALID_SIGNATURE")

		yield finalizeSignable(req, signable, sig)
	}
	catch (ex) {
		logSigning(req, "public-letter-signature-error", signable, ex)
		signablesDb.update(signable, {error: ex, updated_at: new Date})
	}
}

function* finalizeSignable(req, signable, signature) {
	var {xades} = signable

	xades.setSignature(signature)

	signable = signablesDb.update(signable, {
		xades: xades,
		signed: true,
		updated_at: new Date
	})

	xades.setTimestamp(yield hades.timestamp(xades))
	xades.setOcspResponse(yield hades.ocsp(xades.certificate))

	signablesDb.transact(function() {
		// Signatures that finish after the letter got published must not be added
		// as the published letter's list of signers is final.
		var letter = lettersDb.read(sql`
			SELECT id, phase FROM public_letters WHERE id = ${signable.letter_id}
		`)

		if (letter == null || letter.phase != "sign")
			throw new HttpError(405, "Signing Ended", {
				description: req.t("public_letters.errors.signing_ended")
			})

		signable = signablesDb.update(signable, {
			xades: xades,
			timestamped: true,
			updated_at: new Date
		})

		replaceSignature(req, signable)
	})
}

function replaceSignature(req, signable) {
	var [givenName, surname] = getCertificatePersonNames(signable.xades.certificate)

	var oldSignature = signaturesDb.read(sql`
		SELECT * FROM public_letter_signatures
		WHERE letter_id = ${signable.letter_id}
		AND country = ${signable.country}
		AND personal_id = ${signable.personal_id}
	`)

	// Signing again replaces the old signature. As the letter is dated by its
	// last signature, the new one counts as added now.
	if (oldSignature) signaturesDb.delete(oldSignature)

	var signature = signaturesDb.create({
		letter_id: signable.letter_id,
		country: signable.country,
		personal_id: signable.personal_id,
		given_name: givenName,
		surname: surname,
		method: signable.method,
		token: signable.token,
		xades: signable.xades,
		created_at: new Date,
		updated_at: new Date
	})

	logSigning(req, "public-letter-signature-end", signable, null, signature)
}

function validateAge(t, personalId) {
	var birthdate = _.getBirthdateFromPersonalId(personalId)

	if (MIN_AGE > 0 && birthdate > DateFns.addYears(new Date, -MIN_AGE))
		return new HttpError(422, "Too Young", {
			description: t("public_letters.errors.too_young", {age: MIN_AGE})
		})

	return null
}

function rateLimitSigning(t, personalId) {
	var signables = signablesDb.search(sql`
		SELECT created_at FROM public_letter_signables
		WHERE personal_id = ${personalId}
		AND created_at > ${DateFns.addMinutes(new Date, -SIGN_RATE_IN_MINUTES)}
		AND NOT signed
		AND method != 'id-card'
		ORDER BY created_at ASC
		LIMIT ${SIGN_RATE}
	`)

	if (signables.length < SIGN_RATE) return null

	var until = DateFns.addMinutes(signables[0].created_at, SIGN_RATE_IN_MINUTES)
	var minutes = Math.max(DateFns.differenceInMinutes(until, new Date), 1)

	return new HttpError(429, "Too Many Incomplete Signatures", {
		description: t("eid_view.errors.sign_rate_limit", {minutes: minutes})
	})
}

function logSigning(req, event, signable, err, signature) {
	logger.info({
		request_id: req.headers["request-id"],
		event: event,
		public_letter_id: signable.letter_id,
		signable_id: signable.id,
		signature_id: signature ? signature.id : undefined,
		signature_method: signable.method,
		error: err ? err.message : undefined
	})
}

function pathToSignature(signatureOrSignable, extension) {
	var path = signatureOrSignable.country + signatureOrSignable.personal_id
	if (extension) path += "." + extension
	return path + "?token=" + signatureOrSignable.token.toString("hex")
}

function serializeWaitPath(req, res, signable) {
	return req.baseUrl + "/" + pathToSignature(signable)
		+ (res.contentType.name == "text/html" ? "#verification-code" : "")
}

function parseSignatureId(id) { return [id.slice(0, 2), id.slice(2)] }
