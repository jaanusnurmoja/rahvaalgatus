var _ = require("./underscore")
var Jsx = require("j6pack")
var Trix = require("./trix")
var Config = require("root").config
var outdent = require("root/lib/outdent")
var {slug} = require("./initiative")
var TRIX_TYPE = "application/vnd.basecamp.trix+json"
var EXCERPT_LENGTH = 240
exports.TRIX_TYPE = TRIX_TYPE
exports.PHASES = ["edit", "sign", "published"]
exports.slug = slug

exports.path = function({id}) {
	return "/public-letters/" + id
}

exports.url = function(letter) {
	return Config.url + exports.path(letter)
}

exports.slugPath = function({id, slug}) {
	return "/public-letters/" + id + (slug ? "-" + encodeURIComponent(slug) : "")
}

exports.slugUrl = function(letter) {
	return Config.url + exports.slugPath(letter)
}

exports.accessUrl = function(letter) {
	return exports.url(letter) + "?access=" + letter.access_token.toString("hex")
}

exports.imagePath = function(letter, image) {
	var version = image && image.updated_at ? +image.updated_at : ""
	return exports.path(letter) + "/image" + (version ? "?v=" + version : "")
}

exports.imageUrl = function(letter, image) {
	return Config.url + exports.imagePath(letter, image)
}

exports.isAdmin = function(user, letter) {
	return user != null && letter.user_id == user.id
}

exports.isSignable = function(letter) {
	return letter.phase == "sign"
}

// "Eesnimi [Keskmine nimi] Perekonnanimi". Given names in Estonian
// certificates already include any middle names.
exports.signerName = function(signature) {
	return signature.given_name + " " + signature.surname
}

exports.signerBirthdate = function(signature) {
	if (signature.country != "EE") return null
	return _.getBirthdateFromPersonalId(signature.personal_id)
}

// The frozen document that signers sign. Mirrors how initiatives are frozen
// for signing (lib/initiative.js renderForParliament) so a public letter could
// later be reused as a collective address.
exports.renderSignable = function(text) {
	var CSS = outdent`
		body {
			white-space: pre-wrap;
		}
	`

	switch (String(text.content_type)) {
		case TRIX_TYPE: return (
			Jsx("html", {lang: text.language}, [
				Jsx("head", null, [
					Jsx("meta", {charset: "utf-8"}),
					Jsx("title", null, [text.title]),
					Jsx("style", null, [CSS])
				]),

				Jsx("body", null, [
					Jsx("h1", null, [text.title]),
					Trix.render(text.content, {heading: "h2"})
				])
			])
		).toString("doctype")

		default:
			throw new RangeError("Unsupported content type: " + text.content_type)
	}
}

exports.renderHtml = function(text) {
	switch (String(text.content_type)) {
		case TRIX_TYPE: return Trix.render(text.content, {heading: "h2"})

		default:
			throw new RangeError("Unsupported content type: " + text.content_type)
	}
}

// Renders a Trix document to plain text for emails and social media
// descriptions. Lists get bullets or numbers, quotes a leading ">" and links
// their URL in parentheses.
exports.renderPlainText = function(blocks) {
	var out = []
	var numbers = []
	var prevListKind = null

	blocks.forEach(function(block) {
		var attrs = block.attributes
		var last = attrs[attrs.length - 1]
		var depth = attrs.filter(isList).length
		var isItem = last == "bullet" || last == "number"

		var text = block.text.map(function(piece) {
			if (piece.type != "string") return ""
			if (piece.attributes.blockBreak && piece.string == "\n") return ""
			var string = piece.string
			var href = piece.attributes.href

			if (href && href != string && /^(https?|mailto):/.test(href))
				string += " (" + href + ")"

			return string
		}).join("").replace(/\s+$/, "")

		if (!isItem) numbers = []
		else numbers = numbers.slice(0, depth)

		if (text == "" && !isItem) { prevListKind = null; return }

		var prefix = ""

		if (last == "bullet") prefix = "• "
		else if (last == "number") {
			numbers[depth - 1] = (numbers[depth - 1] || 0) + 1
			prefix = numbers[depth - 1] + ". "
		}

		var indent = isItem ? _.repeat("   ", Math.max(depth - 1, 0)) : ""
		var quote = attrs.includes("quote") ? "> " : ""

		var line = text.split("\n").map((l, i) => (
			quote + indent + (i == 0 ? prefix : _.repeat(" ", prefix.length)) + l
		)).join("\n")

		var listKind = isItem ? attrs[0] : null

		// Items of the same list are separated by a single newline, everything
		// else by a blank line.
		if (out.length > 0)
			out.push(listKind && listKind == prevListKind ? "\n" : "\n\n")

		out.push(line)
		prevListKind = listKind
	})

	return out.join("")
}

exports.excerpt = function(blocks, length) {
	length = length || EXCERPT_LENGTH
	var text = exports.renderPlainText(blocks).replace(/\s+/g, " ").trim()
	if (text.length <= length) return text
	var cut = text.slice(0, length)
	var space = cut.lastIndexOf(" ")
	if (space > length * 0.6) cut = cut.slice(0, space)
	return cut.replace(/[\s,.;:–—-]+$/, "") + "…"
}

exports.parseEmails = function(input) {
	return _.uniqBy(String(input || "")
		.split(/[\s,;]+/)
		.map((email) => email.trim().replace(/^<|>$/g, ""))
		.filter(Boolean), (email) => email.toLowerCase())
}

exports.isValidEmail = function(email) {
	return (
		email.length <= 254 &&
		/^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$/.test(email)
	)
}

function isList(attr) { return attr == "bulletList" || attr == "numberList" }
