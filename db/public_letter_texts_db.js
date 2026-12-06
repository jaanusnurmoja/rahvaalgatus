var _ = require("root/lib/underscore")
var Db = require("root/lib/db")
var MediaType = require("medium-type")
var {sqlite} = require("root")
var TRIX_TYPE = "application/vnd.basecamp.trix+json"
exports = module.exports = new Db(Object, sqlite, "public_letter_texts")

exports.parse = function(attrs) {
	return _.defaults({
		created_at: attrs.created_at && new Date(attrs.created_at),
		content_type: attrs.content_type && MediaType.parse(attrs.content_type),

		content: "content" in attrs
			? parseContent(attrs.content_type, attrs.content)
			: undefined
	}, attrs)
}

exports.serialize = function(text) {
	var obj = _.clone(text)

	if ("content" in text)
		obj.content = serializeContent(text.content_type, text.content)

	return obj
}

function parseContent(type, data) {
	switch (String(type)) {
		case TRIX_TYPE: return JSON.parse(String(data))
		default: throw new RangeError("Unsupported content type: " + type)
	}
}

function serializeContent(type, data) {
	switch (String(type)) {
		case TRIX_TYPE: return JSON.stringify(data)
		default: throw new RangeError("Unsupported content type: " + type)
	}
}
