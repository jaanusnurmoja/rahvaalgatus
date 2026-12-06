var _ = require("root/lib/underscore")
var Url = require("url")
var DateFns = require("date-fns")
var Crypto = require("crypto")
var Config = require("root").config
var Zip = require("root/lib/zip")
var Certificate = require("undersign/lib/certificate")
var PublicLetter = require("root/lib/public_letter")
var ValidUser = require("root/test/valid_user")
var ValidLetter = require("root/test/valid_public_letter")
var ValidSignature = require("root/test/valid_public_letter_signature")
var sql = require("sqlate")
var t = require("root/lib/i18n").t.bind(null, Config.language)
var usersDb = require("root/db/users_db")
var lettersDb = require("root/db/public_letters_db")
var signaturesDb = require("root/db/public_letter_signatures_db")
var signablesDb = require("root/db/public_letter_signables_db")
var {newCertificate} = require("root/test/fixtures")
var {newTimestampResponse} = require("root/test/fixtures")
var {newOcspResponse} = require("root/test/fixtures")
var {VALID_ISSUERS} = require("root/test/fixtures")
var {JOHN_RSA_KEYS} = require("root/test/fixtures")
var {hades} = require("root")
var TIMESTAMP_URL = Url.parse(Config.timestampUrl)
var OCSP_URL = Url.parse("http://example.com/ocsp")
var OCSP_URL_OID = require("undersign/lib/x509_asn").OCSP_URL
var ASICE_TYPE = "application/vnd.etsi.asic-e+zip"
var CERTIFICATE_TYPE = "application/pkix-cert"
var ERROR_TYPE = "application/vnd.rahvaalgatus.error+json"
var SIGNABLE_TYPE = "application/vnd.rahvaalgatus.signable"
var SIGNATURE_TYPE = "application/vnd.rahvaalgatus.signature"
var KEY_USAGE_NONREPUDIATION = 64
var TODAY = new Date(2015, 5, 18)
var ADULT_BIRTHDATE = DateFns.addYears(TODAY, -16)
var CHILD_BIRTHDATE = DateFns.addDays(ADULT_BIRTHDATE, 1)
var ADULT_PERSONAL_ID = formatPersonalId(ADULT_BIRTHDATE) + "1337"
var CHILD_PERSONAL_ID = formatPersonalId(CHILD_BIRTHDATE) + "1337"

var SIGN_CERTIFICATE_EXTENSIONS = [{
	extnID: "keyUsage",
	critical: true,
	extnValue: {data: Buffer.from([KEY_USAGE_NONREPUDIATION])}
}, {
	extnID: "authorityInformationAccess",
	extnValue: [{
		accessMethod: OCSP_URL_OID,
		accessLocation: {
			type: "uniformResourceIdentifier",
			value: Url.format(OCSP_URL)
		}
	}]
}]

function newIdCardCertificate(personalId) {
	return new Certificate(newCertificate({
		subject: {
			countryName: "EE",
			organizationName: "ESTEID",
			organizationalUnitName: "digital signature",
			commonName: `SMITH,JOHN,${personalId}`,
			surname: "SMITH",
			givenName: "JOHN",
			serialNumber: `PNOEE-${personalId}`
		},

		extensions: SIGN_CERTIFICATE_EXTENSIONS,
		issuer: VALID_ISSUERS[0],
		publicKey: JOHN_RSA_KEYS.publicKey
	}))
}

describe("PublicLetterSignaturesController", function() {
	require("root/test/web")()
	require("root/test/mitm")()
	require("root/test/db")()
	require("root/test/email")()
	require("root/test/fixtures").csrf()
	require("root/test/time")(TODAY)
	beforeEach(require("root/test/mitm").router)

	beforeEach(function() {
		this.author = usersDb.create(new ValidUser)

		this.letter = lettersDb.create(new ValidLetter({
			user_id: this.author.id,
			phase: "sign",
			title: "Hello, world!"
		}))

		this.cookies = {
			["public_letter_access_" + this.letter.id]:
				this.letter.access_token.toString("hex")
		}
	})

	function* startIdCard(ctx, letter, cert, opts) {
		return yield ctx.request(PublicLetter.path(letter) + "/signatures", {
			method: "POST",
			cookies: opts && opts.cookies || ctx.cookies,

			headers: {
				Accept: `${SIGNABLE_TYPE}, ${ERROR_TYPE}`,
				"Content-Type": CERTIFICATE_TYPE
			},

			body: cert.toBuffer()
		})
	}

	function stubEidServices(router, cert) {
		router.post(TIMESTAMP_URL.path, function(req, res) {
			res.setHeader("Content-Type", "application/timestamp-reply")
			res.end(newTimestampResponse())
		})

		router.post(OCSP_URL.path, function(req, res) {
			res.setHeader("Content-Type", "application/ocsp-response")
			res.end(newOcspResponse(cert))
		})
	}

	function* finishIdCard(ctx, signing, cert) {
		var {xades} = signablesDb.read(sql`SELECT xades FROM public_letter_signables`)
		stubEidServices(ctx.router, cert)
		var signatureBytes = sign(xades.signable)

		return yield ctx.request(signing.headers.location, {
			method: "PUT",
			cookies: ctx.cookies,

			headers: {
				Accept: `application/x-empty, ${ERROR_TYPE}`,
				"Content-Type": SIGNATURE_TYPE
			},

			body: signatureBytes
		})
	}

	describe("POST /", function() {
		it("must sign with ID-card and list the signer", function*() {
			var cert = newIdCardCertificate(ADULT_PERSONAL_ID)
			var signing = yield startIdCard(this, this.letter, cert)

			signing.statusCode.must.equal(202)
			signing.statusMessage.must.equal("Signing with ID-card")
			signing.headers["content-type"].must.equal(SIGNABLE_TYPE)

			// The signed document is the frozen text of the letter.
			var xades = hades.new(cert, [{
				path: "public-letter.html",
				type: "text/html",
				hash: this.letter.text_sha256
			}])

			signing.body.must.eql(xades.signableHash)

			var signables = signablesDb.search(sql`
				SELECT * FROM public_letter_signables
			`)

			signables.length.must.equal(1)
			signables[0].letter_id.must.equal(this.letter.id)
			signables[0].country.must.equal("EE")
			signables[0].personal_id.must.equal(ADULT_PERSONAL_ID)
			signables[0].method.must.equal("id-card")
			signables[0].signed.must.be.false()
			signaturesDb.search(sql`SELECT * FROM public_letter_signatures`)
				.must.be.empty()

			var signed = yield finishIdCard(this, signing, cert)
			signed.statusCode.must.equal(204)
			signed.statusMessage.must.equal("Signed with ID-card")
			signed.headers.location.must.equal(PublicLetter.slugPath(this.letter))

			var signatures = signaturesDb.search(sql`
				SELECT * FROM public_letter_signatures
			`)

			signatures.length.must.equal(1)
			signatures[0].must.have.property("letter_id", this.letter.id)
			signatures[0].must.have.property("country", "EE")
			signatures[0].must.have.property("personal_id", ADULT_PERSONAL_ID)
			signatures[0].must.have.property("given_name", "John")
			signatures[0].must.have.property("surname", "Smith")
			signatures[0].must.have.property("method", "id-card")
			signatures[0].token.must.eql(signables[0].token)
			signatures[0].created_at.must.eql(new Date)

			lettersDb.read(this.letter.id).signature_count.must.equal(1)

			var res = yield this.request(PublicLetter.slugPath(this.letter), {
				cookies: this.cookies
			})

			res.statusCode.must.equal(200)
			res.body.must.include("John Smith")
		})

		it("must reject signing without access to the letter", function*() {
			var cert = newIdCardCertificate(ADULT_PERSONAL_ID)
			var res = yield startIdCard(this, this.letter, cert, {cookies: {}})
			res.statusCode.must.equal(403)
			signablesDb.search(sql`SELECT * FROM public_letter_signables`).must.be.empty()
		})

		it("must respond with 405 if signing has not started", function*() {
			var letter = lettersDb.create(new ValidLetter({
				user_id: this.author.id,
				phase: "edit"
			}))

			var cert = newIdCardCertificate(ADULT_PERSONAL_ID)

			var res = yield startIdCard(this, letter, cert, {cookies: {
				["public_letter_access_" + letter.id]: letter.access_token.toString("hex")
			}})

			res.statusCode.must.equal(405)
			res.statusMessage.must.equal("Signing Not Yet Started")
			res.headers["content-type"].must.equal(ERROR_TYPE)
			res.body.description.must.equal(t("public_letters.errors.signing_not_started"))
		})

		it("must respond with 405 if the letter has been published", function*() {
			var letter = lettersDb.create(new ValidLetter({
				user_id: this.author.id,
				phase: "published"
			}))

			var cert = newIdCardCertificate(ADULT_PERSONAL_ID)
			var res = yield startIdCard(this, letter, cert, {cookies: {}})

			res.statusCode.must.equal(405)
			res.statusMessage.must.equal("Signing Ended")
			res.body.description.must.equal(t("public_letters.errors.signing_ended"))
			signablesDb.search(sql`SELECT * FROM public_letter_signables`).must.be.empty()
		})

		it("must respond with 422 if signer is too young", function*() {
			var cert = newIdCardCertificate(CHILD_PERSONAL_ID)
			var res = yield startIdCard(this, this.letter, cert)

			res.statusCode.must.equal(422)
			res.statusMessage.must.equal("Too Young")
			res.body.description.must.equal(t("public_letters.errors.too_young", {age: 16}))
			signablesDb.search(sql`SELECT * FROM public_letter_signables`).must.be.empty()
		})

		it("must not let signing finish after the letter was published",
			function*() {
			var cert = newIdCardCertificate(ADULT_PERSONAL_ID)
			var signing = yield startIdCard(this, this.letter, cert)
			signing.statusCode.must.equal(202)

			// Someone else's signature lets the administrator publish.
			signaturesDb.create(new ValidSignature({letter_id: this.letter.id}))

			lettersDb.update(this.letter.id, {
				phase: "published",
				published_at: new Date,
				letter_date: new Date
			})

			var signed = yield finishIdCard(this, signing, cert)
			signed.statusCode.must.equal(405)
			signed.statusMessage.must.equal("Signing Ended")

			signaturesDb.search(sql`SELECT * FROM public_letter_signatures`)
				.length.must.equal(1)
		})

		it("must replace an earlier signature by the same person", function*() {
			var cert = newIdCardCertificate(ADULT_PERSONAL_ID)

			signaturesDb.create(new ValidSignature({
				letter_id: this.letter.id,
				personal_id: ADULT_PERSONAL_ID,
				created_at: DateFns.addDays(new Date, -1)
			}))

			var signing = yield startIdCard(this, this.letter, cert)
			signing.statusCode.must.equal(202)

			// Signing again while already signed is allowed as the person may have
			// signed with another method before.
			var signed = yield finishIdCard(this, signing, cert)
			signed.statusCode.must.equal(204)

			var signatures = signaturesDb.search(sql`
				SELECT * FROM public_letter_signatures
			`)

			signatures.length.must.equal(1)
			signatures[0].created_at.must.eql(new Date)
			lettersDb.read(this.letter.id).signature_count.must.equal(1)
		})
	})

	describe("GET /:personalId", function() {
		beforeEach(function() {
			this.signature = signaturesDb.create(new ValidSignature({
				letter_id: this.letter.id,
				personal_id: ADULT_PERSONAL_ID
			}))
		})

		function path(letter, signature, ext) {
			return PublicLetter.path(letter) + "/signatures/" + signature.country +
				signature.personal_id + (ext ? "." + ext : "") + "?token=" +
				signature.token.toString("hex")
		}

		it("must respond with the signature container", function*() {
			var res = yield this.request(path(this.letter, this.signature, "asice"), {
				cookies: this.cookies
			})

			res.statusCode.must.equal(200)
			res.headers["content-type"].must.equal(ASICE_TYPE)
			var zip = yield Zip.parse(Buffer.from(res.body))
			var entries = yield Zip.parseEntries(zip)
			entries.must.have.keys([
				"mimetype",
				"META-INF/manifest.xml",
				"public-letter.html",
				"META-INF/signatures-1.xml"
			])
		})

		it("must respond with 404 given the wrong token", function*() {
			var signature = _.assign({}, this.signature, {token: Crypto.randomBytes(12)})

			var res = yield this.request(path(this.letter, signature, "asice"), {
				cookies: this.cookies
			})

			res.statusCode.must.equal(404)
		})
	})

	describe("DELETE /:personalId", function() {
		beforeEach(function() {
			this.signature = signaturesDb.create(new ValidSignature({
				letter_id: this.letter.id,
				personal_id: ADULT_PERSONAL_ID
			}))
		})

		function path(letter, signature) {
			return PublicLetter.path(letter) + "/signatures/" + signature.country +
				signature.personal_id + "?token=" + signature.token.toString("hex")
		}

		it("must revoke the signature while signing", function*() {
			var res = yield this.request(path(this.letter, this.signature), {
				method: "DELETE",
				cookies: this.cookies
			})

			res.statusCode.must.equal(303)
			res.statusMessage.must.equal("Signature Deleted")
			res.headers.location.must.equal(PublicLetter.slugPath(this.letter))
			signaturesDb.search(sql`SELECT * FROM public_letter_signatures`).must.be.empty()
			lettersDb.read(this.letter.id).signature_count.must.equal(0)
		})

		it("must respond with 404 given the wrong token", function*() {
			var signature = _.assign({}, this.signature, {token: Crypto.randomBytes(12)})

			var res = yield this.request(path(this.letter, signature), {
				method: "DELETE",
				cookies: this.cookies
			})

			res.statusCode.must.equal(404)
			signaturesDb.search(sql`SELECT * FROM public_letter_signatures`)
				.length.must.equal(1)
		})

		it("must not revoke once the letter is published", function*() {
			lettersDb.update(this.letter.id, {
				phase: "published",
				published_at: new Date,
				letter_date: new Date
			})

			var res = yield this.request(path(this.letter, this.signature), {
				method: "DELETE"
			})

			res.statusCode.must.equal(405)
			res.statusMessage.must.equal("Cannot Delete Signature as Signing Ended")

			signaturesDb.search(sql`SELECT * FROM public_letter_signatures`)
				.length.must.equal(1)

			lettersDb.read(this.letter.id).signature_count.must.equal(1)
		})
	})
})

function sign(signable) {
	return Crypto.createSign("sha256").update(signable).sign(JOHN_RSA_KEYS.privateKey)
}

function formatPersonalId(date) {
	var sexCentury = date.getFullYear() < 2000 ? "3" : "5"
	var year = String(date.getFullYear()).slice(-2)
	var month = _.padLeft(String(date.getMonth() + 1), 2, "0")
	var day = _.padLeft(String(date.getDate()), 2, "0")
	return sexCentury + year + month + day
}
