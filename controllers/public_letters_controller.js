// Public letters (avalikud kirjad).
//
// A public letter is a classic open letter: its text is drafted together by
// people the administrator invites, then signed with an Estonian eID and
// finally published with the signers' names listed under it. Unlike
// initiatives, signers are public and no signature threshold applies.
//
// Phases:
// - edit: The text is being drafted. Accessible to the administrator and to
//   anyone with the access link. Logged in link holders can edit the text.
// - sign: The text is frozen and can be signed. Accessible as above.
// - published: Public. No more signatures can be added. The letter is dated
//   by its last signature and can be delivered to media and institutions.
var _ = require("root/lib/underscore")
var Url = require("url")
var Jsx = require("j6pack")
var Crypto = require("crypto")
var {Router} = require("express")
var HttpError = require("standard-http-error")
var DateFns = require("date-fns")
var Config = require("root").config
var PublicLetter = require("root/lib/public_letter")
var PublicLetterImage = require("root/lib/public_letter_image")
var Image = require("root/lib/image")
var I18n = require("root/lib/i18n")
var next = require("co-next")
var sql = require("sqlate")
var {sendEmail} = require("root")
var {logger} = require("root")
var lettersDb = require("root/db/public_letters_db")
var textsDb = require("root/db/public_letter_texts_db")
var signaturesDb = require("root/db/public_letter_signatures_db")
var signablesDb = require("root/db/public_letter_signables_db")
var invitationsDb = require("root/db/public_letter_invitations_db")
var imagesDb = require("root/db/public_letter_images_db")
var deliveriesDb = require("root/db/public_letter_deliveries_db")
var {TRIX_TYPE} = require("root/lib/public_letter")
var MEGABYTE = Math.pow(2, 20)
var ACCESS_COOKIE_PREFIX = "public_letter_access_"
var ACCESS_COOKIE_MAX_AGE = 180 * 86400 * 1000
var MAX_INVITATIONS_PER_REQUEST = 50
var MAX_MESSAGE_LENGTH = 2000
var EMPTY_LETTER = {title: "", phase: "edit", language: Config.language}

var RECIPIENTS = exports.RECIPIENTS = (
	Config.publicLetterRecipients ||
	require("root/lib/public_letter_recipients.json")
)

exports.parseId = parseId
exports.renderDeliveryEmail = renderDeliveryEmail
exports.searchSigners = searchSigners
exports.hasAccess = hasAccess
exports.router = Router({mergeParams: true})

exports.router.get("/", function(req, res) {
	var {user} = req

	var letters = lettersDb.search(sql`
		SELECT
			id, title, slug, phase, language, published_at, letter_date,
			signature_count

		FROM public_letters
		WHERE phase = 'published'
		ORDER BY published_at DESC
		LIMIT 500
	`)

	var ownLetters = user ? lettersDb.search(sql`
		SELECT
			id, title, slug, phase, language, created_at, published_at,
			letter_date, signature_count

		FROM public_letters
		WHERE user_id = ${user.id}
		ORDER BY created_at DESC
	`) : []

	res.render("public_letters/index_page.jsx", {letters, ownLetters})
})

exports.router.get("/new", assertUser, function(_req, res) {
	res.render("public_letters/update_page.jsx", {letter: EMPTY_LETTER})
})

exports.router.post("/", assertUser, rateLimit, function(req, res) {
	var {user} = req
	var attrs

	try { attrs = parseText(req.body) }
	catch (err) {
		if (err instanceof HttpError && err.code == 422)
			return void renderTextError(res, EMPTY_LETTER, err)

		throw err
	}

	var letter = lettersDb.transact(function() {
		var letter = lettersDb.create({
			uuid: _.serializeUuid(_.uuidV4()),
			user_id: user.id,
			title: attrs.title,
			slug: PublicLetter.slug(attrs.title),
			language: attrs.language,
			access_token: Crypto.randomBytes(16),
			created_at: new Date,
			updated_at: new Date
		})

		textsDb.create({
			letter_id: letter.id,
			user_id: user.id,
			title: attrs.title,
			content: attrs.content,
			content_type: attrs.content_type,
			language: attrs.language,
			created_at: new Date
		})

		return letter
	})

	logger.info({
		request_id: req.headers["request-id"],
		event: "public-letter-created",
		public_letter_id: letter.id
	})

	res.statusMessage = "Public Letter Created"
	res.flash("notice", req.t("public_letters.flash.created"))
	res.redirect(303, PublicLetter.slugPath(letter))
})

exports.router.use("/:id", function(req, res, next) {
	var {user} = req
	var id = parseId(req.params.id)
	if (id == null) throw new HttpError(404, "Public Letter Not Found")

	var letter = lettersDb.read(sql`
		SELECT letter.*, user.name AS user_name
		FROM public_letters AS letter
		JOIN users AS user ON user.id = letter.user_id
		WHERE letter.id = ${id}
	`)

	if (letter == null) throw new HttpError(404, "Public Letter Not Found")

	var isAdmin = PublicLetter.isAdmin(user, letter)

	if (letter.phase != "published" && req.query.access != null) {
		var token = parseToken(String(req.query.access))

		if (!_.constantTimeEqual(letter.access_token, token))
			throw new HttpError(403, "Invalid Access Link", {
				description: req.t("public_letters.errors.invalid_access_link")
			})

		var cookieName = ACCESS_COOKIE_PREFIX + letter.id

		res.cookie(cookieName, token.toString("hex"), {
			path: "/public-letters",
			httpOnly: true,
			secure: req.secure,
			sameSite: "lax",
			maxAge: ACCESS_COOKIE_MAX_AGE
		})

		req.cookies[cookieName] = token.toString("hex")

		// Remove the token from the address bar so it's less likely to be
		// shared by accident or leaked via the Referer header.
		if (req.method == "GET") {
			var url = Url.parse(req.originalUrl, true)
			delete url.query.access
			delete url.search
			res.statusMessage = "Access Granted"
			return void res.redirect(303, Url.format(url))
		}
	}

	if (!(isAdmin || hasAccess(req, letter)))
		throw new HttpError(403, "Public Letter Not Public", {
			description: req.t("public_letters.errors.not_public")
		})

	req.letter = letter
	req.isLetterAdmin = isAdmin
	res.locals.letter = letter
	next()
})

exports.router.get("/:id", function(req, res) {
	var {user} = req
	var {letter} = req
	var isAdmin = req.isLetterAdmin

	// Redirect to the canonical path with the current title's slug.
	if (req.params.id != String(letter.id) + (letter.slug ? "-" + letter.slug : ""))
		return void res.redirect(301, PublicLetter.slugPath(letter))

	var text = readLatestText(letter)
	var signers = searchSigners(letter)
	var newSignatureToken = req.flash("signatureToken")
	var signature = null
	var thank = false

	if (letter.phase == "sign") {
		if (newSignatureToken) {
			var tokenBuffer = Buffer.from(newSignatureToken, "hex")
			signature = signers.find((s) => s.token.equals(tokenBuffer)) || null
			thank = !!signature
		}
		else if (user && user.personal_id) signature = signers.find((s) => (
			s.country == user.country && s.personal_id == user.personal_id
		)) || null
	}

	var image = imagesDb.read(sql`
		SELECT letter_id, type, generated, author_name, author_url, updated_at
		FROM public_letter_images
		WHERE letter_id = ${letter.id}
	`)

	var invitations = isAdmin ? invitationsDb.search(sql`
		SELECT * FROM public_letter_invitations
		WHERE letter_id = ${letter.id}
		ORDER BY created_at DESC
	`) : []

	var editors = letter.phase != "published" ? textsDb.search(sql`
		SELECT DISTINCT user.name AS name
		FROM public_letter_texts AS text
		JOIN users AS user ON user.id = text.user_id
		WHERE text.letter_id = ${letter.id}
		ORDER BY text.id ASC
	`).map((row) => row.name) : []

	var deliveryCount = letter.phase == "published" ? deliveriesDb.select1(sql`
		SELECT COUNT(*) AS count FROM public_letter_deliveries
		WHERE letter_id = ${letter.id} AND sent_at IS NOT NULL
	`).count : 0

	res.render("public_letters/read_page.jsx", {
		text,
		image,
		thank,
		editors,
		invitations,
		deliveryCount,

		// Never pass personal ids to the view.
		signers: signers.map(serializeSigner),
		signature: signature && serializeSigner(signature),
		signatureToken: signature && signature.token.toString("hex"),
		signatureId: signature && signature.country + signature.personal_id
	})
})

exports.router.get("/:id/image", function(req, res) {
	var image = imagesDb.read(sql`
		SELECT type, preview FROM public_letter_images
		WHERE letter_id = ${req.letter.id}
	`)

	if (image == null) throw new HttpError(404, "No Image")

	res.setHeader("Content-Type", image.type)
	res.setHeader("Content-Length", image.preview.length)
	res.end(image.preview)
})

exports.router.put("/:id/image", assertAdmin, next(function*(req, res) {
	var {user} = req
	var {letter} = req
	var imageFile = req.files && req.files.image
	var attrs = parseImageAttrs(req.body)

	var image = imagesDb.read(sql`
		SELECT letter_id, generated FROM public_letter_images
		WHERE letter_id = ${letter.id}
	`)

	if (imageFile == null && (image == null || image.generated))
		return void respondWithImageError(req, res,
			"Image Missing",
			req.t("INITIATIVE_IMAGE_ERROR_IMAGE_MISSING")
		)

	if (imageFile) {
		if (imageFile.size > 3 * MEGABYTE)
			return void respondWithImageError(req, res,
				"Image Larger Than 3MiB",
				req.t("INITIATIVE_IMAGE_ERROR_IMAGE_TOO_LARGE")
			)

		if (
			!isValidImageType(imageFile.mimetype) ||
			!isValidImageType(Image.identify(imageFile.buffer))
		) return void respondWithImageError(req, res,
			"Invalid Image Format",
			req.t("INITIATIVE_IMAGE_ERROR_INVALID_FORMAT")
		)

		attrs.data = imageFile.buffer
		attrs.type = imageFile.mimetype
		attrs.generated = false
		attrs.uploaded_by_id = user.id

		try { attrs.preview = yield Image.resize(1200, 675, imageFile.buffer) }
		catch (ex) {
			if (ex.message == "Input image exceeds pixel limit")
				return void respondWithImageError(req, res,
					"Image Too Large",
					req.t("INITIATIVE_IMAGE_ERROR_IMAGE_TOO_MANY_PIXELS")
				)

			throw ex
		}
	}

	attrs.updated_at = new Date

	if (image) imagesDb.update(image, attrs)
	else imagesDb.create(_.assign(attrs, {letter_id: letter.id}))

	res.statusMessage = imageFile ? "Image Replaced" : "Image Author Updated"
	res.flash("notice", imageFile
		? req.t("INITIATIVE_IMAGE_UPLOADED")
		: req.t("INITIATIVE_IMAGE_AUTHOR_UPDATED")
	)

	res.redirect(303, PublicLetter.slugPath(letter))
}))

exports.router.delete("/:id/image", assertAdmin, next(function*(req, res) {
	var {letter} = req

	var image = imagesDb.read(sql`
		SELECT letter_id, generated FROM public_letter_images
		WHERE letter_id = ${letter.id}
	`)

	if (image == null || image.generated)
		throw new HttpError(404, "No Uploaded Image")

	imagesDb.delete(image)

	// A published letter must always have a cover image for social media.
	if (letter.phase == "published") yield generateImage(letter)

	res.statusMessage = "Image Deleted"
	res.flash("notice", req.t("public_letters.flash.image_deleted"))
	res.redirect(303, PublicLetter.slugPath(letter))
}))

exports.router.get("/:id/edit", assertUser, function(req, res) {
	var {letter} = req
	assertEditable(req)

	res.render("public_letters/update_page.jsx", {
		letter,
		text: readLatestText(letter)
	})
})

exports.router.post("/:id/texts", assertUser, function(req, res) {
	var {user} = req
	var {letter} = req
	var attrs

	assertEditable(req)

	try { attrs = parseText(req.body) }
	catch (err) {
		if (err instanceof HttpError && err.code == 422)
			return void renderTextError(res, letter, err)

		throw err
	}

	lettersDb.transact(function() {
		textsDb.create({
			letter_id: letter.id,
			user_id: user.id,
			title: attrs.title,
			content: attrs.content,
			content_type: attrs.content_type,
			language: attrs.language,
			created_at: new Date
		})

		lettersDb.update(letter.id, {
			title: attrs.title,
			slug: PublicLetter.slug(attrs.title),
			language: attrs.language,
			updated_at: new Date
		})
	})

	letter = lettersDb.read(letter.id)
	res.statusMessage = "Text Created"
	res.flash("notice", req.t("public_letters.flash.text_saved"))
	res.redirect(303, PublicLetter.slugPath(letter))
})

exports.router.put("/:id", assertAdmin, next(function*(req, res) {
	var {letter} = req

	if (req.body.access === "reset") {
		if (letter.phase == "published")
			throw new HttpError(405, "Published Letters Need No Access Link")

		lettersDb.update(letter.id, {
			access_token: Crypto.randomBytes(16),
			updated_at: new Date
		})

		res.statusMessage = "Access Link Reset"
		res.flash("notice", req.t("public_letters.flash.access_reset"))
		return void res.redirect(303, PublicLetter.slugPath(letter))
	}

	switch (req.body.phase) {
		case "sign": return void updatePhaseToSign(req, res)
		case "edit": return void updatePhaseToEdit(req, res)
		case "published": return void (yield updatePhaseToPublished(req, res))
		default: throw new HttpError(422, "Invalid Attribute")
	}
}))

exports.router.delete("/:id", assertAdmin, function(req, res) {
	var {letter} = req

	if (letter.phase == "published")
		throw new HttpError(405, "Cannot Delete Published Letter", {
			description: req.t("public_letters.errors.cannot_delete_published")
		})

	// Related rows are removed via ON DELETE CASCADE.
	lettersDb.execute(sql`DELETE FROM public_letters WHERE id = ${letter.id}`)

	logger.info({
		request_id: req.headers["request-id"],
		event: "public-letter-deleted",
		public_letter_id: letter.id
	})

	res.statusMessage = "Public Letter Deleted"
	res.flash("notice", req.t("public_letters.flash.deleted"))
	res.redirect(303, "/public-letters")
})

exports.router.post("/:id/invitations", assertAdmin, next(function*(req, res) {
	var {t} = req
	var {user} = req
	var {letter} = req

	if (letter.phase == "published")
		throw new HttpError(405, "Letter Already Published")

	var emails = PublicLetter.parseEmails(req.body.emails)
	var message = String(req.body.message || "").trim()
	var invalid = emails.filter((email) => !PublicLetter.isValidEmail(email))

	if (emails.length == 0) return void respondWithFormError(req, res,
		"No Emails",
		t("public_letters.errors.invitations_empty")
	)

	if (invalid.length > 0) return void respondWithFormError(req, res,
		"Invalid Emails",
		t("public_letters.errors.invitations_invalid", {emails: invalid.join(", ")})
	)

	if (emails.length > MAX_INVITATIONS_PER_REQUEST)
		return void respondWithFormError(req, res,
			"Too Many Emails",
			t("public_letters.errors.invitations_too_many", {
				count: MAX_INVITATIONS_PER_REQUEST
			})
		)

	if (message.length > MAX_MESSAGE_LENGTH) return void respondWithFormError(
		req,
		res,
		"Message Too Long",
		t("public_letters.errors.message_too_long", {length: MAX_MESSAGE_LENGTH})
	)

	var sentCount = invitationsDb.select1(sql`
		SELECT COUNT(*) AS count FROM public_letter_invitations
		WHERE letter_id = ${letter.id}
	`).count

	if (sentCount + emails.length > Config.publicLetterMaxInvitations)
		return void respondWithFormError(req, res,
			"Invitation Limit Reached",
			t("public_letters.errors.invitations_limit", {
				count: Config.publicLetterMaxInvitations
			})
		)

	var lang = emailLanguage(letter)
	var accessUrl = PublicLetter.accessUrl(letter)
	var failed = []

	for (var i = 0; i < emails.length; ++i) {
		var invitation = invitationsDb.create({
			letter_id: letter.id,
			email: emails[i],
			phase: letter.phase,
			created_at: new Date,
			created_by_id: user.id
		})

		try {
			yield sendEmail({
				from: Config.publicLetterEmail,
				to: emails[i],
				subject: I18n.t(lang, "public_letters.invitation_email.subject_" +
					letter.phase, {title: letter.title}),

				text: renderInvitationEmail(lang, letter, {
					inviterName: user.name,
					message,
					accessUrl
				})
			})

			invitationsDb.update(invitation, {sent_at: new Date})
		}
		catch (ex) {
			logger.error({
				request_id: req.headers["request-id"],
				event: "public-letter-invitation-error",
				public_letter_id: letter.id,
				error: ex.message
			})

			failed.push(emails[i])
		}
	}

	res.statusMessage = "Invitations Sent"
	res.flash("notice", failed.length == 0
		? t("public_letters.flash.invitations_sent", {count: emails.length})
		: t("public_letters.flash.invitations_partially_sent", {
			count: emails.length - failed.length,
			failed: failed.join(", ")
		})
	)

	res.redirect(303, PublicLetter.slugPath(letter) + "#letter-admin")
}))

exports.router.get("/:id/deliveries", assertAdmin, function(req, res) {
	var {letter} = req
	assertPublished(req)

	var deliveries = deliveriesDb.search(sql`
		SELECT * FROM public_letter_deliveries
		WHERE letter_id = ${letter.id}
		ORDER BY created_at DESC
	`)

	var text = readLatestText(letter)
	var signers = searchSigners(letter)
	var replyTo = req.user.email_confirmed_at ? req.user.email : null

	res.render("public_letters/deliveries_page.jsx", {
		recipients: RECIPIENTS,
		deliveries,
		replyTo,
		preview: renderDeliveryEmail(letter, text, signers, {
			replyTo: null,
			adminName: req.user.name
		})
	})
})

exports.router.post("/:id/deliveries", assertAdmin, next(function*(req, res) {
	var {t} = req
	var {user} = req
	var {letter} = req
	assertPublished(req)

	var selected = _.uniq(_.concat(req.body.recipients || []).map(String))
	var unknown = selected.filter((id) => !_.find(RECIPIENTS, {id}))

	if (unknown.length > 0) throw new HttpError(422, "Unknown Recipients")

	var others = PublicLetter.parseEmails(req.body.other_emails)
	var invalid = others.filter((email) => !PublicLetter.isValidEmail(email))

	if (invalid.length > 0) return void respondWithFormError(req, res,
		"Invalid Emails",
		t("public_letters.errors.invitations_invalid", {emails: invalid.join(", ")})
	)

	var recipients = _.uniqBy(selected.map((id) => _.find(RECIPIENTS, {id})).map(
		(recipient) => ({
			id: recipient.id,
			name: recipient.name,
			email: recipient.email
		})
	).concat(others.map((email) => ({id: null, name: email, email}))), (r) => (
		r.email.toLowerCase()
	))

	if (recipients.length == 0) return void respondWithFormError(req, res,
		"No Recipients",
		t("public_letters.errors.deliveries_empty")
	)

	var alreadySent = deliveriesDb.search(sql`
		SELECT recipient_email FROM public_letter_deliveries
		WHERE letter_id = ${letter.id} AND sent_at IS NOT NULL
	`).map((d) => d.recipient_email.toLowerCase())

	recipients = recipients.filter((r) => (
		!alreadySent.includes(r.email.toLowerCase())
	))

	if (recipients.length == 0) return void respondWithFormError(req, res,
		"Already Delivered",
		t("public_letters.errors.deliveries_already_sent")
	)

	var sentCount = deliveriesDb.select1(sql`
		SELECT COUNT(*) AS count FROM public_letter_deliveries
		WHERE letter_id = ${letter.id}
	`).count

	if (sentCount + recipients.length > Config.publicLetterMaxRecipients)
		return void respondWithFormError(req, res,
			"Delivery Limit Reached",
			t("public_letters.errors.deliveries_limit", {
				count: Config.publicLetterMaxRecipients
			})
		)

	var replyTo = (
		_.parseBoolean(req.body.reply_to) &&
		user.email &&
		user.email_confirmed_at
	) ? user.email : null

	var text = readLatestText(letter)
	var signers = searchSigners(letter)

	var email = renderDeliveryEmail(letter, text, signers, {
		replyTo,
		adminName: user.name
	})

	var failed = []

	for (var i = 0; i < recipients.length; ++i) {
		var recipient = recipients[i]

		var delivery = deliveriesDb.create({
			letter_id: letter.id,
			recipient_id: recipient.id,
			recipient_name: recipient.name,
			recipient_email: recipient.email,
			reply_to: replyTo,
			created_at: new Date,
			created_by_id: user.id
		})

		try {
			yield sendEmail({
				from: Config.publicLetterEmail,
				to: recipient.email,
				replyTo: replyTo || undefined,
				subject: email.subject,
				text: email.text,
				html: email.html
			})

			deliveriesDb.update(delivery, {sent_at: new Date})
		}
		catch (ex) {
			logger.error({
				request_id: req.headers["request-id"],
				event: "public-letter-delivery-error",
				public_letter_id: letter.id,
				error: ex.message
			})

			deliveriesDb.update(delivery, {error: {message: ex.message}})
			failed.push(recipient.email)
		}
	}

	logger.info({
		request_id: req.headers["request-id"],
		event: "public-letter-delivered",
		public_letter_id: letter.id,
		recipient_count: recipients.length - failed.length
	})

	res.statusMessage = "Delivered"
	res.flash("notice", failed.length == 0
		? t("public_letters.flash.delivered", {count: recipients.length})
		: t("public_letters.flash.partially_delivered", {
			count: recipients.length - failed.length,
			failed: failed.join(", ")
		})
	)

	res.redirect(303, PublicLetter.path(letter) + "/deliveries")
}))

exports.router.use("/:id/signatures",
	require("./public_letters/signatures_controller").router)

exports.router.use(function(err, req, res, next) {
	if (err instanceof HttpError && err.code === 404) {
		res.statusCode = err.code
		res.statusMessage = err.message

		res.render("error_page.jsx", {
			title: req.t("public_letters.errors.not_found_title"),
			body: req.t("public_letters.errors.not_found_body")
		})
	}
	else next(err)
})

function updatePhaseToSign(req, res) {
	var {letter} = req

	if (letter.phase != "edit")
		throw new HttpError(405, "Can Only Start Signing When Editing")

	var text = readLatestText(letter)
	if (text == null) throw new HttpError(422, "No Text")

	var html = PublicLetter.renderSignable(text)

	lettersDb.update(letter.id, {
		phase: "sign",
		title: text.title,
		slug: PublicLetter.slug(text.title),
		language: text.language,
		text: html,
		text_type: "text/html",
		text_sha256: _.sha256(html),
		signing_started_at: new Date,
		updated_at: new Date
	})

	logger.info({
		request_id: req.headers["request-id"],
		event: "public-letter-signing-started",
		public_letter_id: letter.id
	})

	res.statusMessage = "Signing Started"
	res.flash("notice", req.t("public_letters.flash.signing_started"))
	res.redirect(303, PublicLetter.slugPath(letter) + "#letter-admin")
}

function updatePhaseToEdit(req, res) {
	var {letter} = req

	if (letter.phase != "sign")
		throw new HttpError(405, "Can Only Return to Editing When Signing")

	var updated = lettersDb.transact(function() {
		var count = signaturesDb.select1(sql`
			SELECT COUNT(*) AS count FROM public_letter_signatures
			WHERE letter_id = ${letter.id}
		`).count

		if (count > 0) return false

		lettersDb.update(letter.id, {
			phase: "edit",
			text: null,
			text_type: null,
			text_sha256: null,
			signing_started_at: null,
			updated_at: new Date
		})

		return true
	})

	if (!updated) throw new HttpError(409, "Letter Already Signed", {
		description: req.t("public_letters.errors.already_signed")
	})

	res.statusMessage = "Returned to Editing"
	res.flash("notice", req.t("public_letters.flash.returned_to_editing"))
	res.redirect(303, PublicLetter.slugPath(letter))
}

function* updatePhaseToPublished(req, res) {
	var {letter} = req

	if (letter.phase != "sign")
		throw new HttpError(405, "Can Only Publish When Signing")

	var published = lettersDb.transact(function() {
		var row = signaturesDb.select1(sql`
			SELECT COUNT(*) AS count, MAX(created_at) AS last_created_at
			FROM public_letter_signatures
			WHERE letter_id = ${letter.id}
		`)

		if (row.count == 0) return null

		var now = new Date

		lettersDb.update(letter.id, {
			phase: "published",
			published_at: now,
			letter_date: new Date(row.last_created_at),
			updated_at: now
		})

		return lettersDb.read(letter.id)
	})

	if (published == null) throw new HttpError(422, "No Signatures", {
		description: req.t("public_letters.errors.publish_without_signatures")
	})

	// Clear unfinished signing attempts. Any still running in the background
	// will fail when finalizing as the letter is no longer signable.
	signablesDb.execute(sql`
		DELETE FROM public_letter_signables WHERE letter_id = ${letter.id}
	`)

	var image = imagesDb.read(sql`
		SELECT letter_id, generated FROM public_letter_images
		WHERE letter_id = ${letter.id}
	`)

	if (image == null || image.generated) yield generateImage(published)

	logger.info({
		request_id: req.headers["request-id"],
		event: "public-letter-published",
		public_letter_id: letter.id,
		signature_count: published.signature_count
	})

	res.statusMessage = "Published"
	res.flash("notice", req.t("public_letters.flash.published"))
	res.redirect(303, PublicLetter.slugPath(published))
}

function* generateImage(letter) {
	var png = yield PublicLetterImage.generate({
		title: letter.title,
		signatureCount: letter.signature_count,
		language: emailLanguage(letter)
	})

	var attrs = {
		data: png,
		type: PublicLetterImage.TYPE,
		preview: png,
		generated: true,
		author_name: null,
		author_url: null,
		uploaded_by_id: null,
		updated_at: new Date
	}

	var image = imagesDb.read(sql`
		SELECT letter_id FROM public_letter_images WHERE letter_id = ${letter.id}
	`)

	if (image) imagesDb.update(image, attrs)
	else imagesDb.create(_.assign(attrs, {letter_id: letter.id}))
}

function readLatestText(letter) {
	return textsDb.read(sql`
		SELECT * FROM public_letter_texts
		WHERE letter_id = ${letter.id}
		ORDER BY id DESC
		LIMIT 1
	`)
}

function searchSigners(letter) {
	return signaturesDb.search(sql`
		SELECT id, country, personal_id, given_name, surname, token, created_at
		FROM public_letter_signatures
		WHERE letter_id = ${letter.id}
		ORDER BY created_at ASC, id ASC
	`)
}

function serializeSigner(signature) {
	return {
		id: signature.id,
		name: PublicLetter.signerName(signature),
		birthdate: PublicLetter.signerBirthdate(signature),
		created_at: signature.created_at
	}
}

function hasAccess(req, letter) {
	if (letter.phase == "published") return true

	var cookie = req.cookies && req.cookies[ACCESS_COOKIE_PREFIX + letter.id]
	if (!cookie) return false

	var token = parseToken(String(cookie))
	return _.constantTimeEqual(letter.access_token, token)
}

function assertUser(req, _res, next) {
	if (req.user == null) throw new HttpError(401)
	next()
}

function assertAdmin(req, _res, next) {
	if (req.user == null) throw new HttpError(401)

	if (!req.isLetterAdmin) throw new HttpError(403, "Not Letter Admin", {
		description: req.t("public_letters.errors.not_admin")
	})

	next()
}

function assertEditable(req) {
	if (req.letter.phase != "edit") throw new HttpError(403, "Not Editable", {
		description: req.t("public_letters.errors.not_editable")
	})
}

function assertPublished(req) {
	if (req.letter.phase != "published")
		throw new HttpError(405, "Letter Not Yet Published")
}

function rateLimit(req, res, next) {
	var {user} = req

	var letters = lettersDb.search(sql`
		SELECT created_at FROM public_letters
		WHERE user_id = ${user.id}
		AND created_at > ${DateFns.addMinutes(new Date, -15)}
		ORDER BY created_at ASC
		LIMIT 10
	`)

	if (letters.length < 10) return void next()

	var until = DateFns.addMinutes(letters[0].created_at, 15)
	var minutes = Math.max(DateFns.differenceInMinutes(until, new Date), 1)

	res.statusCode = 429
	res.statusMessage = "Too Many Public Letters"

	res.render("error_page.jsx", {
		title: req.t("public_letters.errors.rate_limit_title"),
		body: req.t("public_letters.errors.rate_limit_body", {minutes})
	})
}

var validateText = require("root/lib/json_schema").new({
	type: "object",
	additionalProperties: false,
	required: ["title", "content", "language"],

	properties: {
		title: {type: "string", minLength: 1, maxLength: 200},
		content: {type: "array"},
		content_type: {const: TRIX_TYPE},
		language: {enum: Config.initiativeLanguages}
	}
})

exports.TEXT_SCHEMA = validateText.schema

function parseText(obj) {
	var content

	// If JavaScript is disabled, content is left as an empty string.
	try {
		content = typeof obj.content == "string" && obj.content
			? JSON.parse(obj.content)
			: []
	}
	catch (ex) {
		if (ex instanceof SyntaxError) content = null
		else throw ex
	}

	var errors, attrs = {
		title: String(obj.title || "").trim(),
		content,
		content_type: TRIX_TYPE,
		language: obj.language || Config.language
	}

	if (errors = validateText(attrs)) throw new HttpError(422, "Invalid Attributes", {
		attributes: attrs,
		errors
	})

	return attrs
}

function renderTextError(res, letter, err) {
	res.statusCode = err.code
	res.statusMessage = err.message

	res.render("public_letters/update_page.jsx", {
		letter,

		text: {
			title: err.attributes.title,
			content: _.isArray(err.attributes.content) ? err.attributes.content : [],
			content_type: TRIX_TYPE,
			language: err.attributes.language
		},

		errors: err.errors
	})
}

var validateImage = require("root/lib/json_schema").new({
	type: "object",
	additionalProperties: false,

	properties: {
		author_name: {type: "string", maxLength: 100},
		author_url: {type: "string", maxLength: 1024}
	}
})

function parseImageAttrs(obj) {
	var err, attrs = {}

	if ("author_name" in obj) attrs.author_name = String(obj.author_name).trim()
	if ("author_url" in obj) attrs.author_url = String(obj.author_url).trim()

	if (err = validateImage(attrs)) throw new HttpError(422, "Invalid Attributes", {
		attributes: err
	})

	return attrs
}

function respondWithImageError(req, res, statusMessage, description) {
	res.statusCode = 422
	res.statusMessage = statusMessage

	res.render("error_page.jsx", {
		title: req.t("INITIATIVE_IMAGE_ERROR_TITLE"),
		body: description
	})
}

function respondWithFormError(req, res, statusMessage, description) {
	res.statusCode = 422
	res.statusMessage = statusMessage

	res.render("error_page.jsx", {
		title: req.t("public_letters.errors.form_title"),
		body: description
	})
}

function isValidImageType(type) {
	switch (type) {
		case "image/png":
		case "image/jpeg": return true
		default: return false
	}
}

function renderInvitationEmail(lang, letter, opts) {
	var t = I18n.t.bind(null, lang)

	return [
		t("public_letters.invitation_email.greeting"),

		t("public_letters.invitation_email.body_" + letter.phase, {
			inviterName: opts.inviterName,
			title: letter.title
		}),

		opts.message ? t("public_letters.invitation_email.message_heading") +
			"\n\n" + opts.message : null,

		t("public_letters.invitation_email.link", {url: opts.accessUrl}),
		t("public_letters.invitation_email.footer_" + letter.phase),
		t("public_letters.invitation_email.signature")
	].filter(Boolean).join("\n\n") + "\n"
}

// Renders the letter for delivering it to media and institutions. The letter
// goes into the email body (no digital signature container), its title into
// both the subject and the body, followed by the signers' names, a link to the
// letter on Rahvaalgatus and a confirmation that everyone listed has signed it
// on Rahvaalgatus.
function renderDeliveryEmail(letter, text, signers, opts) {
	var lang = emailLanguage(letter)
	var t = I18n.t.bind(null, lang)
	var url = PublicLetter.url(letter)
	var date = I18n.formatDate("numeric", letter.letter_date)
	var names = signers.map(PublicLetter.signerName)
	var title = text ? text.title : letter.title

	var confirmation = t("public_letters.delivery_email.confirmation", {
		count: names.length,
		siteUrl: Config.url
	})

	var replyNote = opts.replyTo ? t("public_letters.delivery_email.reply_to", {
		adminName: opts.adminName
	}) : null

	var plain = [
		title,
		text ? PublicLetter.renderPlainText(text.content) : null,
		date,

		t("public_letters.delivery_email.signers", {count: names.length}) +
			"\n" + names.join("\n"),

		"—",
		t("public_letters.delivery_email.link", {url}),
		confirmation,
		replyNote
	].filter(Boolean).join("\n\n") + "\n"

	var html = Jsx("html", {lang: letter.language}, [
		Jsx("head", null, [Jsx("meta", {charset: "utf-8"})]),

		Jsx("body", {style: "font-family: Georgia, serif; color: #222; line-height: 1.5;"}, [
			Jsx("h1", {style: "font-size: 22px;"}, [title]),
			text ? Jsx("div", null, [PublicLetter.renderHtml(text)]) : null,
			Jsx("p", null, [date]),

			Jsx("p", null, [Jsx("strong", null, [
				t("public_letters.delivery_email.signers", {count: names.length})
			])]),

			Jsx("p", null, [_.intersperse(names, Jsx("br"))]),

			Jsx("hr", {style: "border: 0; border-top: 1px solid #ddd;"}),

			Jsx("p", {style: "font-family: Arial, sans-serif; font-size: 13px; color: #555;"}, [
				t("public_letters.delivery_email.link_label"), " ",
				Jsx("a", {href: url}, [url])
			]),

			Jsx("p", {style: "font-family: Arial, sans-serif; font-size: 13px; color: #555;"}, [
				confirmation
			]),

			replyNote ? Jsx("p", {
				style: "font-family: Arial, sans-serif; font-size: 13px; color: #555;"
			}, [replyNote]) : null
		])
	]).toString("doctype")

	return {subject: title, text: plain, html}
}

function emailLanguage(letter) {
	return Config.languages.includes(letter.language)
		? letter.language
		: Config.language
}

function parseId(id) {
	var match = /^(\d+)(?:-|$)/.exec(id)
	return match ? Number(match[1]) : null
}

function parseToken(token) {
	// Some email clients include trailing punctuation in links.
	return Buffer.from(token.replace(/[^A-Fa-f0-9]/g, ""), "hex")
}
