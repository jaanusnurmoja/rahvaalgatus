var demand = require("must")
var PublicLetter = require("root/lib/public_letter")
var PublicLetterImage = require("root/lib/public_letter_image")
var {newTrixDocument} = require("root/test/fixtures")
var PNG_MAGIC = Buffer.from("89504e470d0a1a0a", "hex")

function block(text, attributes) {
	return {
		text: [
			{type: "string", attributes: {}, string: text},
			{type: "string", attributes: {blockBreak: true}, string: "\n"}
		],

		attributes: attributes || []
	}
}

describe("PublicLetter", function() {
	describe(".parseEmails", function() {
		it("must split on whitespace, commas and semicolons", function() {
			PublicLetter.parseEmails("a@example.com, b@example.com;c@example.com\nd@example.com")
				.must.eql(["a@example.com", "b@example.com", "c@example.com", "d@example.com"])
		})

		it("must strip angle brackets", function() {
			PublicLetter.parseEmails("<a@example.com>").must.eql(["a@example.com"])
		})

		it("must remove case-insensitive duplicates", function() {
			PublicLetter.parseEmails("a@example.com A@EXAMPLE.COM")
				.must.eql(["a@example.com"])
		})

		it("must return an empty array given nothing", function() {
			PublicLetter.parseEmails("").must.eql([])
			PublicLetter.parseEmails(null).must.eql([])
		})
	})

	describe(".isValidEmail", function() {
		it("must accept valid addresses", function() {
			PublicLetter.isValidEmail("john@example.com").must.be.true()
			PublicLetter.isValidEmail("john.smith+tag@mail.example.ee").must.be.true()
		})

		it("must reject invalid addresses", function() {
			PublicLetter.isValidEmail("john").must.be.false()
			PublicLetter.isValidEmail("john@example").must.be.false()
			PublicLetter.isValidEmail("john smith@example.com").must.be.false()
			PublicLetter.isValidEmail("john@@example.com").must.be.false()
			PublicLetter.isValidEmail("a@" + "b".repeat(250) + ".ee").must.be.false()
		})
	})

	describe(".signerName", function() {
		it("must join given name and surname", function() {
			PublicLetter.signerName({given_name: "Mari Liis", surname: "Maasikas"})
				.must.equal("Mari Liis Maasikas")
		})
	})

	describe(".signerBirthdate", function() {
		it("must derive the birthdate from an Estonian personal id", function() {
			PublicLetter.signerBirthdate({country: "EE", personal_id: "49403136526"})
				.must.eql(new Date(1994, 2, 13))
		})

		it("must return null for other countries", function() {
			demand(PublicLetter.signerBirthdate({
				country: "LT",
				personal_id: "49403136526"
			})).be.null()
		})
	})

	describe(".renderPlainText", function() {
		it("must separate paragraphs with blank lines", function() {
			PublicLetter.renderPlainText([block("Hello"), block("World")])
				.must.equal("Hello\n\nWorld")
		})

		it("must number and bullet lists", function() {
			PublicLetter.renderPlainText([
				block("One", ["numberList", "number"]),
				block("Two", ["numberList", "number"]),
				block("Dot", ["bulletList", "bullet"])
			]).must.equal("1. One\n2. Two\n\n• Dot")
		})

		it("must prefix quotes", function() {
			PublicLetter.renderPlainText([block("Quoted", ["quote"])])
				.must.equal("> Quoted")
		})

		it("must include link targets", function() {
			PublicLetter.renderPlainText([{
				text: [
					{type: "string", attributes: {href: "https://example.com/x"}, string: "here"},
					{type: "string", attributes: {blockBreak: true}, string: "\n"}
				],

				attributes: []
			}]).must.equal("here (https://example.com/x)")
		})
	})

	describe(".excerpt", function() {
		it("must return short text as is", function() {
			PublicLetter.excerpt(newTrixDocument("Short text")).must.equal("Short text")
		})

		it("must cut long text at a word and add an ellipsis", function() {
			var excerpt = PublicLetter.excerpt(newTrixDocument("word ".repeat(100)), 50)
			excerpt.length.must.be.at.most(51)
			excerpt.must.match(/word…$/)
		})
	})

	describe(".renderSignable", function() {
		it("must render a standalone HTML document with title and text",
			function() {
			var html = PublicLetter.renderSignable({
				title: "A <title>",
				content: newTrixDocument("Body & more"),
				content_type: PublicLetter.TRIX_TYPE,
				language: "et"
			})

			html.must.include("<!DOCTYPE html>")
			html.must.include('<html lang="et">')
			html.must.include("<h1>A &lt;title&gt;</h1>")
			html.must.include("Body &amp; more")
		})

		it("must render identically every time to keep the hash stable", function() {
			var text = {
				title: "T",
				content: newTrixDocument("B"),
				content_type: PublicLetter.TRIX_TYPE,
				language: "et"
			}

			PublicLetter.renderSignable(text).must.equal(PublicLetter.renderSignable(text))
		})
	})

	describe(".accessUrl", function() {
		it("must include the token in hex", function() {
			var url = PublicLetter.accessUrl({id: 5, access_token: Buffer.from("00ff", "hex")})
			url.must.match(/\/public-letters\/5\?access=00ff$/)
		})
	})
})

describe("PublicLetterImage", function() {
	it("must generate a 1200x630 PNG", function*() {
		var png = yield PublicLetterImage.generate({
			title: "A rather long title that needs to wrap over several lines to fit",
			signatureCount: 12,
			language: "et"
		})

		png.slice(0, 8).must.eql(PNG_MAGIC)
		png.readUInt32BE(16).must.equal(1200)
		png.readUInt32BE(20).must.equal(630)
	})

	it("must handle a very long title", function*() {
		var png = yield PublicLetterImage.generate({
			title: "Word ".repeat(200),
			signatureCount: 1,
			language: "en"
		})

		png.slice(0, 8).must.eql(PNG_MAGIC)
	})

	it("must not break on markup characters in the title", function*() {
		var png = yield PublicLetterImage.generate({
			title: "<b>Tom & Jerry</b> \"quoted\"",
			signatureCount: 0,
			language: "et"
		})

		png.slice(0, 8).must.eql(PNG_MAGIC)
	})
})
