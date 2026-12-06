var _ = require("root/lib/underscore")
var Db = require("root/lib/db")
var MediaType = require("medium-type")
var {sqlite} = require("root")
exports = module.exports = new Db(Object, sqlite, "public_letter_images")

exports.idAttribute = "letter_id"
exports.idColumn = "letter_id"

exports.parse = function(attrs) {
	return _.defaults({
		type: attrs.type && MediaType.parse(attrs.type),
		generated: !!attrs.generated,
		updated_at: attrs.updated_at && new Date(attrs.updated_at)
	}, attrs)
}
