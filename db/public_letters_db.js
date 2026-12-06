var _ = require("root/lib/underscore")
var Db = require("root/lib/db")
var MediaType = require("medium-type")
var {sqlite} = require("root")
exports = module.exports = new Db(Object, sqlite, "public_letters")

exports.idAttribute = "id"
exports.idColumn = "id"

exports.parse = function(attrs) {
	return _.defaults({
		created_at: attrs.created_at && new Date(attrs.created_at),
		updated_at: attrs.updated_at && new Date(attrs.updated_at),
		signing_started_at: attrs.signing_started_at &&
			new Date(attrs.signing_started_at),
		published_at: attrs.published_at && new Date(attrs.published_at),
		letter_date: attrs.letter_date && new Date(attrs.letter_date),
		text_type: attrs.text_type && MediaType.parse(attrs.text_type)
	}, attrs)
}
