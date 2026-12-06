var _ = require("root/lib/underscore")
var StreamTransport = require("nodemailer/lib/stream-transport")
var streamTransport = new StreamTransport({buffer: true})
var createEmailer = require("./emailer")
var parseEmailMime = require("emailjs-mime-parser").default

module.exports = function(opts) {
	var send = createEmailer(opts, streamTransport)

	function sendEmail(email) {
		// NOTE: Lazy bind send.sent to permit overwriting when clearing in tests.
		return send(email).then(function(res) {
			sendEmail.sent.push(_.assign(res, parseEmail(res.message)))
			return res
		})
	}

	sendEmail.sent = []
	return sendEmail
}

function parseEmail(msg) {
	var email = parseEmailMime(msg.toString())

	// Messages with both text and HTML bodies are multipart/alternative.
	var parts = email.childNodes || []
	var textPart = parts.find(isType.bind(null, "text/plain")) || email
	var htmlPart = parts.find(isType.bind(null, "text/html"))

	return {
		headers: _.mapValues(email.headers, parseHeader),
		body: decode(textPart.content),
		html: htmlPart ? decode(htmlPart.content) : null
	}

	function parseHeader(values) {
		return values.length > 1 ? values.map((v) => v.value) : values[0].value
	}
}

function isType(type, part) {
	return part.contentType != null && part.contentType.value == type
}

function decode(content) {
	return Buffer.from(content).toString().replace(/\n$/, "")
}
