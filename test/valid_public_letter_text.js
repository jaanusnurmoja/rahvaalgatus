var _ = require("root/lib/underscore")
var {newTrixDocument} = require("root/test/fixtures")
var TRIX_TYPE = require("root/lib/public_letter").TRIX_TYPE

module.exports = function(attrs) {
	return _.assign({
		created_at: new Date,
		title: "Textual title #" + _.uniqueId(),
		content: newTrixDocument("Textual body #" + _.uniqueId()),
		content_type: TRIX_TYPE,
		language: "et"
	}, attrs)
}
