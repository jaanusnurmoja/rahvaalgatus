var _ = require("root/lib/underscore")
var Crypto = require("crypto")
var PublicLetter = require("root/lib/public_letter")
var {newTrixDocument} = require("root/test/fixtures")
var TRIX_TYPE = PublicLetter.TRIX_TYPE

// A letter in the "sign" or "published" phase has its text frozen as HTML.
module.exports = function(attrs) {
	var createdAt = new Date
	var phase = attrs && attrs.phase || "edit"
	var title = attrs && attrs.title || "Open letter #" + _.uniqueId()

	var letter = _.assign({
		uuid: _.serializeUuid(_.uuidV4()),
		phase: phase,
		title: title,
		slug: PublicLetter.slug(title),
		language: "et",
		access_token: Crypto.randomBytes(16),
		created_at: createdAt,
		updated_at: createdAt
	}, attrs)

	if (phase != "edit") {
		var html = PublicLetter.renderSignable({
			title: letter.title,
			content: newTrixDocument("Body of " + letter.title),
			content_type: TRIX_TYPE,
			language: letter.language
		})

		_.defaults(letter, {
			text: html,
			text_type: "text/html",
			text_sha256: _.sha256(html),
			signing_started_at: createdAt
		})
	}

	if (phase == "published") _.defaults(letter, {
		published_at: createdAt,
		letter_date: createdAt
	})

	return letter
}
