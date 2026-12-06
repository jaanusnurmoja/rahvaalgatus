var _ = require("root/lib/underscore")
var DateFns = require("date-fns")
var Config = require("root").config
var PublicLetter = require("root/lib/public_letter")
var ValidUser = require("root/test/valid_user")
var ValidLetter = require("root/test/valid_public_letter")
var ValidText = require("root/test/valid_public_letter_text")
var ValidSignature = require("root/test/valid_public_letter_signature")
var I18n = require("root/lib/i18n")
var sql = require("sqlate")
var t = I18n.t.bind(null, "et")
var parseHtml = require("root/test/html").parse
var usersDb = require("root/db/users_db")
var lettersDb = require("root/db/public_letters_db")
var textsDb = require("root/db/public_letter_texts_db")
var signaturesDb = require("root/db/public_letter_signatures_db")
var signablesDb = require("root/db/public_letter_signables_db")
var invitationsDb = require("root/db/public_letter_invitations_db")
var imagesDb = require("root/db/public_letter_images_db")
var deliveriesDb = require("root/db/public_letter_deliveries_db")
var {newTrixDocument} = require("root/test/fixtures")
var ValidSignable = require("root/test/valid_signable")
var {serializeCookies} = require("root/test/web")
var {parseCookies} = require("root/test/web")
var demand = require("must")
var HTML_TYPE = "text/html; charset=utf-8"
var PNG_MAGIC = Buffer.from("89504e470d0a1a0a", "hex")

describe("PublicLettersController", function() {
	require("root/test/web")()
	require("root/test/mitm")()
	require("root/test/db")()
	require("root/test/email")()
	require("root/test/fixtures").csrf()

	function create(attrs) {
		var author = attrs && attrs.author || usersDb.create(new ValidUser)
		var letter = lettersDb.create(new ValidLetter(_.assign({
			user_id: author.id
		}, _.omit(attrs, "author"))))

		textsDb.create(new ValidText({
			letter_id: letter.id,
			user_id: author.id,
			title: letter.title,
			content: newTrixDocument("Body of " + letter.title),
			language: letter.language
		}))

		return lettersDb.read(letter.id)
	}

	// Cookies given per request are merged with the CSRF and session cookies.
	function access(letter) {
		return {cookies: {
			["public_letter_access_" + letter.id]: letter.access_token.toString("hex")
		}}
	}

	describe("GET /", function() {
		it("must list only published letters to anonymous users", function*() {
			var published = create({phase: "published", title: "Published one"})
			create({phase: "sign", title: "Secret signing"})
			create({phase: "edit", title: "Secret draft"})

			var res = yield this.request("/public-letters")
			res.statusCode.must.equal(200)
			res.headers["content-type"].must.equal(HTML_TYPE)
			res.body.must.include("Published one")
			res.body.must.include(PublicLetter.slugPath(published))
			res.body.must.not.include("Secret signing")
			res.body.must.not.include("Secret draft")
		})

		describe("when logged in", function() {
			require("root/test/fixtures").user()

			it("must list own unpublished letters", function*() {
				create({author: this.user, phase: "edit", title: "My draft"})
				create({phase: "edit", title: "Somebody else's draft"})

				var res = yield this.request("/public-letters")
				res.statusCode.must.equal(200)
				res.body.must.include("My draft")
				res.body.must.not.include("Somebody else's draft")
			})
		})
	})

	describe("GET /new", function() {
		it("must respond with 401 when not logged in", function*() {
			var res = yield this.request("/public-letters/new")
			res.statusCode.must.equal(401)
		})

		describe("when logged in", function() {
			require("root/test/fixtures").user()

			it("must render the editor", function*() {
				var res = yield this.request("/public-letters/new")
				res.statusCode.must.equal(200)
				res.body.must.include("trix-editor")
			})
		})
	})

	describe("POST /", function() {
		it("must respond with 401 when not logged in", function*() {
			var res = yield this.request("/public-letters", {
				method: "POST",
				form: {
					title: "Hello",
					content: JSON.stringify(newTrixDocument("Body")),
					language: "et"
				}
			})

			res.statusCode.must.equal(401)
		})

		describe("when logged in", function() {
			require("root/test/fixtures").user()

			it("must create a letter in the edit phase with a text", function*() {
				var res = yield this.request("/public-letters", {
					method: "POST",
					form: {
						title: "Hello, world!",
						content: JSON.stringify(newTrixDocument("Body")),
						language: "en"
					}
				})

				res.statusCode.must.equal(303)

				var letters = lettersDb.search(sql`SELECT * FROM public_letters`)
				letters.length.must.equal(1)
				var letter = letters[0]
				letter.must.have.property("user_id", this.user.id)
				letter.must.have.property("phase", "edit")
				letter.must.have.property("title", "Hello, world!")
				letter.must.have.property("language", "en")
				letter.must.have.property("signature_count", 0)
				letter.access_token.length.must.equal(16)
				res.headers.location.must.equal(PublicLetter.slugPath(letter))

				var texts = textsDb.search(sql`SELECT * FROM public_letter_texts`)
				texts.length.must.equal(1)
				texts[0].must.have.property("letter_id", letter.id)
				texts[0].must.have.property("title", "Hello, world!")
				texts[0].content.must.eql(newTrixDocument("Body"))
			})

			it("must respond with 422 given no title", function*() {
				var res = yield this.request("/public-letters", {
					method: "POST",
					form: {
						title: "  ",
						content: JSON.stringify(newTrixDocument("Body")),
						language: "et"
					}
				})

				res.statusCode.must.equal(422)
				res.body.must.include(t("public_letters.update.errors.title_min_length"))
				lettersDb.search(sql`SELECT * FROM public_letters`).must.be.empty()
			})

			it("must respond with 422 given an unsupported language", function*() {
				var res = yield this.request("/public-letters", {
					method: "POST",
					form: {
						title: "Hello",
						content: JSON.stringify(newTrixDocument("Body")),
						language: "xx"
					}
				})

				res.statusCode.must.equal(422)
				lettersDb.search(sql`SELECT * FROM public_letters`).must.be.empty()
			})
		})
	})

	describe("GET /:id", function() {
		describe("when edit phase", function() {
			beforeEach(function() { this.letter = create({phase: "edit"}) })

			it("must respond with 403 without the access link", function*() {
				var res = yield this.request(PublicLetter.path(this.letter))
				res.statusCode.must.equal(403)
				res.body.must.include(t("public_letters.errors.not_public"))
			})

			it("must respond with 403 given a wrong access link", function*() {
				var res = yield this.request(
					PublicLetter.path(this.letter) + "?access=" + _.randomHex(16)
				)

				res.statusCode.must.equal(403)
				res.body.must.include(t("public_letters.errors.invalid_access_link"))
			})

			it("must grant access with a cookie and hide the token from the URL",
				function*() {
				var res = yield this.request(PublicLetter.path(this.letter) + "?access=" +
					this.letter.access_token.toString("hex"))
				res.statusCode.must.equal(303)
				res.headers.location.must.equal(PublicLetter.path(this.letter))
				res.headers.location.must.not.include("access=")

				var cookies = parseCookies(res.headers["set-cookie"])
				var name = "public_letter_access_" + this.letter.id
				cookies[name].value.must.equal(this.letter.access_token.toString("hex"))
				cookies[name].httpOnly.must.be.true()

				res = yield this.request(PublicLetter.slugPath(this.letter), {
					headers: {Cookie: serializeCookies(cookies)}
				})

				res.statusCode.must.equal(200)
				res.body.must.include(this.letter.title)
				res.body.must.include(t("public_letters.read.edit_notice"))
			})

			it("must not be indexable", function*() {
				var res = yield this.request(PublicLetter.slugPath(this.letter), {
					cookies: access(this.letter).cookies
				})

				res.statusCode.must.equal(200)
				var dom = parseHtml(res.body)
				var robots = dom.querySelector("meta[name=robots]")
				robots.getAttribute("content").must.include("noindex")
			})

			it("must respond with 404 for a missing letter", function*() {
				var res = yield this.request("/public-letters/42")
				res.statusCode.must.equal(404)
			})

			describe("as the administrator", function() {
				beforeEach(function() {
					this.author = usersDb.read(this.letter.user_id)
				})

				require("root/test/fixtures").user()

				it("must not show the admin panel to other users", function*() {
					var res = yield this.request(PublicLetter.slugPath(this.letter), {
						cookies: access(this.letter).cookies
					})

					res.statusCode.must.equal(200)
					res.body.must.not.include("letter-admin")
				})
			})
		})

		describe("when sign phase", function() {
			beforeEach(function() { this.letter = create({phase: "sign"}) })

			it("must list signers by name and show signing form", function*() {
				signaturesDb.create(new ValidSignature({
					letter_id: this.letter.id,
					given_name: "Mari Liis",
					surname: "Maasikas",
					personal_id: "49403136526"
				}))

				var res = yield this.request(PublicLetter.slugPath(this.letter), {
					cookies: access(this.letter).cookies
				})

				res.statusCode.must.equal(200)
				var dom = parseHtml(res.body)
				var signers = dom.querySelectorAll(".signer-list .signer")
				signers.length.must.equal(1)
				signers[0].querySelector(".name").textContent.must.equal("Mari Liis Maasikas")
				signers[0].querySelector(".signer-popup").textContent.must.include("13.03.1994")
				dom.querySelector("#create-signature-view").must.exist()
			})
		})

		describe("when published", function() {
			beforeEach(function() {
				this.letter = create({
					phase: "published",
					title: "Please do something",
					letter_date: new Date(2015, 5, 18, 13, 37),
					published_at: new Date(2015, 5, 19)
				})

				signaturesDb.create(new ValidSignature({
					letter_id: this.letter.id,
					given_name: "Mari Liis",
					surname: "Maasikas",
					personal_id: "49403136526"
				}))

				signaturesDb.create(new ValidSignature({
					letter_id: this.letter.id,
					given_name: "Jaan",
					surname: "Tamm",
					personal_id: "37605030299"
				}))
			})

			it("must be visible to anyone with the date of the letter", function*() {
				var res = yield this.request(PublicLetter.slugPath(this.letter))
				res.statusCode.must.equal(200)
				res.body.must.include("Please do something")
				res.body.must.include("18.06.2015")
				res.body.must.include(t("public_letters.read.published_notice", {
					date: "19.06.2015"
				}))
			})

			it("must redirect to the canonical slug path", function*() {
				var res = yield this.request(PublicLetter.path(this.letter))
				res.statusCode.must.equal(301)
				res.headers.location.must.equal(PublicLetter.slugPath(this.letter))
			})

			it("must list signers' names with birthdates in popups", function*() {
				var res = yield this.request(PublicLetter.slugPath(this.letter))
				res.statusCode.must.equal(200)

				var dom = parseHtml(res.body)
				var names = _.map(dom.querySelectorAll(".signer-list .name"), "textContent")
				names.must.eql(["Mari Liis Maasikas", "Jaan Tamm"])

				var popups = _.map(dom.querySelectorAll(".signer-popup"), "textContent")
				popups[0].must.include("Mari Liis Maasikas")
				popups[0].must.include("13.03.1994")
				popups[1].must.include("Jaan Tamm")
				popups[1].must.include("3.05.1976")

				dom.querySelectorAll(".signer-info summary").length.must.equal(2)
			})

			it("must not show the signing form or admin panel", function*() {
				var res = yield this.request(PublicLetter.slugPath(this.letter))
				res.statusCode.must.equal(200)
				res.body.must.not.include("create-signature-view")
				res.body.must.not.include("letter-admin")
				res.body.must.be.a.string()
			})

			it("must include social media metadata", function*() {
				imagesDb.create({
					letter_id: this.letter.id,
					data: PNG_MAGIC,
					type: "image/png",
					preview: PNG_MAGIC,
					generated: 1,
					updated_at: new Date
				})

				var res = yield this.request(PublicLetter.slugPath(this.letter))
				res.statusCode.must.equal(200)

				var dom = parseHtml(res.body)
				var metas = dom.head.querySelectorAll("meta")
				var attr = (name) => _.find(metas, (m) => (
					m.getAttribute("property") == name || m.getAttribute("name") == name
				))

				attr("twitter:card").getAttribute("content").must.equal("summary_large_image")
				attr("og:title").getAttribute("content").must.equal("Please do something")
				attr("og:url").getAttribute("content").must.equal(PublicLetter.slugUrl(this.letter))
				attr("og:description").getAttribute("content").must.include("Body of Please do something")
				attr("description").getAttribute("content").must.include("Body of Please do something")
				attr("og:image").getAttribute("content").must.include(Config.url + PublicLetter.path(this.letter) + "/image")
				demand(_.find(metas, (m) => m.getAttribute("name") == "robots")).be.undefined()
			})
		})
	})

	describe("PUT /:id", function() {
		require("root/test/fixtures").user()

		describe("when not the administrator", function() {
			it("must respond with 403", function*() {
				var letter = create({phase: "edit"})

				var res = yield this.request(PublicLetter.path(letter), {
					method: "PUT",
					cookies: access(letter).cookies,
					form: {phase: "sign"}
				})

				res.statusCode.must.equal(403)
				lettersDb.read(letter.id).phase.must.equal("edit")
			})
		})

		describe("when the administrator", function() {
			it("must start signing, freezing the text", function*() {
				var letter = create({author: this.user, phase: "edit", title: "Old"})

				textsDb.create(new ValidText({
					letter_id: letter.id,
					user_id: this.user.id,
					title: "Final title",
					content: newTrixDocument("Final body"),
					created_at: DateFns.addSeconds(new Date, 1)
				}))

				var res = yield this.request(PublicLetter.path(letter), {
					method: "PUT",
					form: {phase: "sign"}
				})

				res.statusCode.must.equal(303)
				res.statusMessage.must.equal("Signing Started")

				var updated = lettersDb.read(letter.id)
				updated.must.have.property("phase", "sign")
				updated.must.have.property("title", "Final title")
				updated.text.must.include("Final body")
				updated.text.must.include("<h1>Final title</h1>")
				updated.text_sha256.must.eql(_.sha256(updated.text))
				updated.signing_started_at.must.be.a.date()
			})

			it("must return to editing if there are no signatures", function*() {
				var letter = create({author: this.user, phase: "sign"})

				var res = yield this.request(PublicLetter.path(letter), {
					method: "PUT",
					form: {phase: "edit"}
				})

				res.statusCode.must.equal(303)
				var updated = lettersDb.read(letter.id)
				updated.must.have.property("phase", "edit")
				updated.must.have.property("text", null)
				updated.must.have.property("signing_started_at", null)
			})

			it("must not return to editing if there are signatures", function*() {
				var letter = create({author: this.user, phase: "sign"})
				signaturesDb.create(new ValidSignature({letter_id: letter.id}))

				var res = yield this.request(PublicLetter.path(letter), {
					method: "PUT",
					form: {phase: "edit"}
				})

				res.statusCode.must.equal(409)
				res.body.must.include(t("public_letters.errors.already_signed"))
				lettersDb.read(letter.id).phase.must.equal("sign")
			})

			it("must not publish without signatures", function*() {
				var letter = create({author: this.user, phase: "sign"})

				var res = yield this.request(PublicLetter.path(letter), {
					method: "PUT",
					form: {phase: "published"}
				})

				res.statusCode.must.equal(422)
				lettersDb.read(letter.id).phase.must.equal("sign")
			})

			it("must publish dating the letter by the last signature and generate an image",
				function*() {
				var letter = create({author: this.user, phase: "sign"})
				var first = new Date(2015, 5, 15, 10)
				var last = new Date(2015, 5, 17, 18, 30)

				signaturesDb.create(new ValidSignature({
					letter_id: letter.id, created_at: last, updated_at: last
				}))

				signaturesDb.create(new ValidSignature({
					letter_id: letter.id, created_at: first, updated_at: first
				}))

				signablesDb.create(_.assign(_.pick(new ValidSignable, [
					"country", "personal_id", "token", "method", "xades",
					"created_at", "updated_at"
				]), {letter_id: letter.id}))

				var res = yield this.request(PublicLetter.path(letter), {
					method: "PUT",
					form: {phase: "published"}
				})

				res.statusCode.must.equal(303)
				res.statusMessage.must.equal("Published")

				var updated = lettersDb.read(letter.id)
				updated.must.have.property("phase", "published")
				updated.published_at.must.be.a.date()
				updated.letter_date.must.eql(last)

				// Open signables must go away so nobody can finish signing after
				// publishing.
				signablesDb.search(sql`SELECT * FROM public_letter_signables`)
					.must.be.empty()

				var image = imagesDb.read(sql`
					SELECT * FROM public_letter_images WHERE letter_id = ${letter.id}
				`)

				image.generated.must.be.true()
				String(image.type).must.equal("image/png")
				image.data.slice(0, 8).must.eql(PNG_MAGIC)
			})

			it("must not overwrite an uploaded image when publishing", function*() {
				var letter = create({author: this.user, phase: "sign"})
				signaturesDb.create(new ValidSignature({letter_id: letter.id}))

				imagesDb.create({
					letter_id: letter.id,
					data: Buffer.from("custom"),
					type: "image/png",
					preview: Buffer.from("custom"),
					generated: 0,
					uploaded_by_id: this.user.id,
					updated_at: new Date
				})

				var res = yield this.request(PublicLetter.path(letter), {
					method: "PUT",
					form: {phase: "published"}
				})

				res.statusCode.must.equal(303)

				var image = imagesDb.read(sql`
					SELECT * FROM public_letter_images WHERE letter_id = ${letter.id}
				`)

				image.generated.must.be.false()
				String(image.data).must.equal("custom")
			})

			it("must reset the access link", function*() {
				var letter = create({author: this.user, phase: "edit"})

				var res = yield this.request(PublicLetter.path(letter), {
					method: "PUT",
					form: {access: "reset"}
				})

				res.statusCode.must.equal(303)
				var updated = lettersDb.read(letter.id)
				updated.access_token.length.must.equal(16)
				updated.access_token.must.not.eql(letter.access_token)
			})
		})

		describe("when the access link has been reset", function() {
			it("must not let others in with the old link", function*() {
				var letter = create({phase: "edit"})
				var old = letter.access_token
				lettersDb.update(letter.id, {access_token: Buffer.alloc(16, 1)})

				var res = yield this.request(PublicLetter.slugPath(letter), {
					cookies: {["public_letter_access_" + letter.id]: old.toString("hex")}
				})

				res.statusCode.must.equal(403)
			})
		})
	})

	describe("DELETE /:id", function() {
		require("root/test/fixtures").user()

		it("must delete an unpublished letter", function*() {
			var letter = create({author: this.user, phase: "sign"})
			signaturesDb.create(new ValidSignature({letter_id: letter.id}))

			var res = yield this.request(PublicLetter.path(letter), {
				method: "DELETE"
			})

			res.statusCode.must.equal(303)
			lettersDb.search(sql`SELECT * FROM public_letters`).must.be.empty()
			signaturesDb.search(sql`SELECT * FROM public_letter_signatures`).must.be.empty()
		})

		it("must not delete a published letter", function*() {
			var letter = create({author: this.user, phase: "published"})

			var res = yield this.request(PublicLetter.path(letter), {
				method: "DELETE"
			})

			res.statusCode.must.equal(405)
			lettersDb.read(letter.id).must.exist()
		})

		it("must not delete another user's letter", function*() {
			var letter = create({phase: "edit"})

			var res = yield this.request(PublicLetter.path(letter), {
				method: "DELETE",
				cookies: access(letter).cookies
			})

			res.statusCode.must.equal(403)
			lettersDb.read(letter.id).must.exist()
		})
	})

	describe("POST /:id/texts", function() {
		require("root/test/fixtures").user()

		it("must let a link holder add a text while editing", function*() {
			var letter = create({phase: "edit", title: "Draft"})

			var res = yield this.request(PublicLetter.path(letter) + "/texts", {
				method: "POST",
				cookies: access(letter).cookies,
				form: {
					title: "Better draft",
					content: JSON.stringify(newTrixDocument("Better body")),
					language: "et"
				}
			})

			res.statusCode.must.equal(303)
			var updated = lettersDb.read(letter.id)
			updated.title.must.equal("Better draft")

			var texts = textsDb.search(sql`
				SELECT * FROM public_letter_texts ORDER BY id DESC
			`)

			texts.length.must.equal(2)
			texts[0].user_id.must.equal(this.user.id)
			texts[0].title.must.equal("Better draft")
		})

		it("must respond with 403 without access", function*() {
			var letter = create({phase: "edit"})

			var res = yield this.request(PublicLetter.path(letter) + "/texts", {
				method: "POST",
				form: {
					title: "Hacked",
					content: JSON.stringify(newTrixDocument("Hacked")),
					language: "et"
				}
			})

			res.statusCode.must.equal(403)
			textsDb.search(sql`SELECT * FROM public_letter_texts`).length.must.equal(1)
		})

		it("must not edit once signing has started", function*() {
			var letter = create({author: this.user, phase: "sign"})

			var res = yield this.request(PublicLetter.path(letter) + "/texts", {
				method: "POST",
				form: {
					title: "Changed",
					content: JSON.stringify(newTrixDocument("Changed")),
					language: "et"
				}
			})

			res.statusCode.must.equal(403)
			res.body.must.include(t("public_letters.errors.not_editable"))
			lettersDb.read(letter.id).title.must.equal(letter.title)
		})
	})

	describe("POST /:id/invitations", function() {
		require("root/test/fixtures").user()

		it("must respond with 403 for non-administrators", function*() {
			var letter = create({phase: "edit"})

			var res = yield this.request(PublicLetter.path(letter) + "/invitations", {
				method: "POST",
				cookies: access(letter).cookies,
				form: {emails: "a@example.com"}
			})

			res.statusCode.must.equal(403)
			this.emails.must.be.empty()
		})

		it("must email the access link from the public letter address",
			function*() {
			var letter = create({author: this.user, phase: "edit", title: "Hello"})

			var res = yield this.request(PublicLetter.path(letter) + "/invitations", {
				method: "POST",
				form: {
					emails: "a@example.com, B@example.com\nnot-an-email@",
					message: "Please help me."
				}
			})

			// The invalid address rejects the whole batch.
			res.statusCode.must.equal(422)
			res.body.must.include("not-an-email@")
			this.emails.must.be.empty()

			res = yield this.request(PublicLetter.path(letter) + "/invitations", {
				method: "POST",
				form: {
					emails: "a@example.com, B@example.com\na@EXAMPLE.com",
					message: "Please help me."
				}
			})

			res.statusCode.must.equal(303)
			this.emails.length.must.equal(2)

			var email = this.emails[0]
			email.envelope.from.must.equal("avalik.kiri@rahvaalgatus.ee")
			email.envelope.to.must.eql(["a@example.com"])
			email.headers.subject.must.equal(t("public_letters.invitation_email.subject_edit", {title: "Hello"}))
			email.body.must.include(PublicLetter.accessUrl(letter))
			email.body.must.include("Please help me.")

			this.emails[1].envelope.to.must.eql(["B@example.com"])

			var invitations = invitationsDb.search(sql`
				SELECT * FROM public_letter_invitations ORDER BY id
			`)

			invitations.length.must.equal(2)
			invitations[0].must.have.property("phase", "edit")
			invitations[0].sent_at.must.be.a.date()
		})

		it("must use the signing wording in the sign phase", function*() {
			var letter = create({author: this.user, phase: "sign", title: "Hello"})

			var res = yield this.request(PublicLetter.path(letter) + "/invitations", {
				method: "POST",
				form: {emails: "a@example.com"}
			})

			res.statusCode.must.equal(303)
			this.emails.length.must.equal(1)
			this.emails[0].headers.subject.must.equal(t("public_letters.invitation_email.subject_sign", {title: "Hello"}))
			this.emails[0].body.must.include(PublicLetter.accessUrl(letter))
		})

		it("must not invite once published", function*() {
			var letter = create({author: this.user, phase: "published"})

			var res = yield this.request(PublicLetter.path(letter) + "/invitations", {
				method: "POST",
				form: {emails: "a@example.com"}
			})

			res.statusCode.must.equal(405)
			this.emails.must.be.empty()
		})
	})

	describe("GET /:id/deliveries", function() {
		require("root/test/fixtures").user()

		it("must respond with 403 for non-administrators", function*() {
			var letter = create({phase: "published"})
			var res = yield this.request(PublicLetter.path(letter) + "/deliveries")
			res.statusCode.must.equal(403)
		})

		it("must not be available before publishing", function*() {
			var letter = create({author: this.user, phase: "sign"})
			var res = yield this.request(PublicLetter.path(letter) + "/deliveries")
			res.statusCode.must.equal(405)
		})

		it("must render recipients and a preview", function*() {
			var letter = create({
				author: this.user,
				phase: "published",
				title: "Preview me"
			})

			signaturesDb.create(new ValidSignature({
				letter_id: letter.id,
				given_name: "Mari Liis",
				surname: "Maasikas"
			}))

			var res = yield this.request(PublicLetter.path(letter) + "/deliveries")
			res.statusCode.must.equal(200)
			res.body.must.include("uudised@err.ee")
			res.body.must.include("Preview me")
			res.body.must.include("Mari Liis Maasikas")
		})
	})

	describe("POST /:id/deliveries", function() {
		require("root/test/fixtures").user()

		beforeEach(function() {
			this.letter = create({
				author: this.user,
				phase: "published",
				title: "Please act",
				letter_date: new Date(2015, 5, 18)
			})

			signaturesDb.create(new ValidSignature({
				letter_id: this.letter.id,
				given_name: "Mari Liis",
				surname: "Maasikas"
			}))

			signaturesDb.create(new ValidSignature({
				letter_id: this.letter.id,
				given_name: "Jaan",
				surname: "Tamm"
			}))
		})

		it("must send the letter in the email body with title as subject",
			function*() {
			var res = yield this.request(
				PublicLetter.path(this.letter) + "/deliveries", {
				method: "POST",
				form: {
					recipients: ["err-uudised", "riigikogu"],
					other_emails: "someone@example.com"
				}
			})

			res.statusCode.must.equal(303)
			this.emails.length.must.equal(3)

			var email = this.emails[0]
			email.envelope.from.must.equal("avalik.kiri@rahvaalgatus.ee")
			email.envelope.to.must.eql(["uudised@err.ee"])
			email.headers.subject.must.equal("Please act")

			// The title is also in the message body, followed by the text.
			email.body.must.include("Please act")
			email.body.must.include("Body of Please act")
			email.html.must.include("<h1")
			email.html.must.include("Body of Please act")
			email.body.must.include("18.06.2015")

			// Signers by name, a link to the letter and the confirmation, but no
			// attached signature container.
			email.body.must.include("Mari Liis Maasikas")
			email.body.must.include("Jaan Tamm")
			email.body.must.include(PublicLetter.url(this.letter))
			email.body.must.include(t("public_letters.delivery_email.confirmation", {
				count: 2,
				siteUrl: Config.url
			}))

			email.headers["content-type"].must.not.include("multipart/mixed")

			this.emails.map((e) => e.envelope.to[0]).sort().must.eql([
				"riigikogu@riigikogu.ee",
				"someone@example.com",
				"uudised@err.ee"
			])

			var deliveries = deliveriesDb.search(sql`
				SELECT * FROM public_letter_deliveries ORDER BY id
			`)

			deliveries.length.must.equal(3)
			deliveries.forEach((d) => d.sent_at.must.be.a.date())
		})

		it("must not send to the same recipient twice", function*() {
			var path = PublicLetter.path(this.letter) + "/deliveries"

			var res = yield this.request(path, {
				method: "POST",
				form: {recipients: "err-uudised"}
			})

			res.statusCode.must.equal(303)
			this.emails.length.must.equal(1)

			res = yield this.request(path, {
				method: "POST",
				form: {recipients: "err-uudised"}
			})

			res.statusCode.must.equal(422)
			this.emails.length.must.equal(1)
		})

		it("must respond with 422 given no recipients", function*() {
			var res = yield this.request(
				PublicLetter.path(this.letter) + "/deliveries", {
				method: "POST",
				form: {}
			})

			res.statusCode.must.equal(422)
			res.body.must.include(t("public_letters.errors.deliveries_empty"))
			this.emails.must.be.empty()
		})

		it("must respond with 422 given an unknown recipient", function*() {
			var res = yield this.request(
				PublicLetter.path(this.letter) + "/deliveries", {
				method: "POST",
				form: {recipients: "nobody"}
			})

			res.statusCode.must.equal(422)
			this.emails.must.be.empty()
		})

		it("must set reply-to to the administrator's confirmed email on request",
			function*() {
			usersDb.update(this.user, {
				email: "admin@example.com",
				email_confirmed_at: new Date
			})

			var res = yield this.request(
				PublicLetter.path(this.letter) + "/deliveries", {
				method: "POST",
				form: {recipients: "err-uudised", reply_to: "true"}
			})

			res.statusCode.must.equal(303)
			this.emails[0].headers["reply-to"].must.eql([
				{address: "admin@example.com", name: ""}
			])
		})

		it("must respond with 403 for non-administrators", function*() {
			var other = create({phase: "published"})

			var res = yield this.request(PublicLetter.path(other) + "/deliveries", {
				method: "POST",
				form: {recipients: "err-uudised"}
			})

			res.statusCode.must.equal(403)
			this.emails.must.be.empty()
		})
	})

	describe("GET /:id/image", function() {
		it("must serve the image of a published letter", function*() {
			var letter = create({phase: "published"})

			imagesDb.create({
				letter_id: letter.id,
				data: PNG_MAGIC,
				type: "image/png",
				preview: PNG_MAGIC,
				generated: 1,
				updated_at: new Date
			})

			var res = yield this.request(PublicLetter.path(letter) + "/image")
			res.statusCode.must.equal(200)
			res.headers["content-type"].must.equal("image/png")
		})

		it("must not serve the image of an unpublished letter without access",
			function*() {
			var letter = create({phase: "sign"})

			imagesDb.create({
				letter_id: letter.id,
				data: PNG_MAGIC,
				type: "image/png",
				preview: PNG_MAGIC,
				generated: 0,
				uploaded_by_id: letter.user_id,
				updated_at: new Date
			})

			var res = yield this.request(PublicLetter.path(letter) + "/image")
			res.statusCode.must.equal(403)
		})
	})
})
