var _ = require("root/lib/underscore")
var Db = require("root/lib/db")
var {sqlite} = require("root")
exports = module.exports = new Db(Object, sqlite, "public_letter_deliveries")

exports.parse = function(attrs) {
	return _.defaults({
		created_at: attrs.created_at && new Date(attrs.created_at),
		sent_at: attrs.sent_at && new Date(attrs.sent_at),
		error: attrs.error && JSON.parse(attrs.error)
	}, attrs)
}

exports.serialize = function(model) {
	var obj = _.clone(model)
	if ("error" in model) obj.error = model.error && JSON.stringify(model.error)
	return obj
}
