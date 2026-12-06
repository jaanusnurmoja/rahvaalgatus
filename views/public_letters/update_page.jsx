/** @jsx Jsx */
var Jsx = require("j6pack")
var LetterPage = require("./letter_page")
var PublicLetter = require("root/lib/public_letter")
var {Form} = require("../page")
var {Flash} = require("../page")
var {javascript} = require("root/lib/jsx")
var LANGUAGES = require("root").config.initiativeLanguages
var {TEXT_SCHEMA} = require("root/controllers/public_letters_controller")

module.exports = function(attrs) {
	var {req} = attrs
	var {t} = req
	var {letter} = attrs
	var {flash} = attrs
	var {text} = attrs
	var {errors} = attrs
	var isNew = letter.id == null
	var textLanguage = text && text.language || letter.language

	return <LetterPage
		page="edit-public-letter"
		class={isNew ? "new-initiative" : ""}
		title={isNew ? t("public_letters.update.new_title") : letter.title}
		letter={letter}
		headerless={isNew}
		req={req}
	>
		<Form
			id="public-letter-form"
			method="post"
			req={req}
			class="initiative-section transparent-section"

			action={isNew
				? "/public-letters"
				: PublicLetter.path(letter) + "/texts"
			}
		><center><div id="initiative-sheet" class="initiative-sheet">
			<Flash flash={flash} />

			<script src="/assets/html5.js" />
			<script src="/assets/editor.js" />

			<h1 class="form-title">
				{isNew
					? t("public_letters.update.new_title")
					: t("public_letters.update.edit_title")
				}
			</h1>

			<p class="description">
				{t("public_letters.update.description")}
			</p>

			{errors ? <div class="errors">
				{t("public_letters.update.errors.description")}

				<ul>{errors.map(function(err) { switch (err.keywordLocation) {
					case "#/properties/title/minLength": return <li>
						{t("public_letters.update.errors.title_min_length")}
					</li>

					case "#/properties/title/maxLength": return <li>
						{t("public_letters.update.errors.title_max_length", {
							length: TEXT_SCHEMA.properties.title.maxLength
						})}
					</li>

					case "#/properties/content/type": return <li>
						{t("public_letters.update.errors.content_invalid")}
					</li>

					default: return null
				}})}</ul>
			</div> : null}

			<input
				type="text"
				name="title"
				placeholder={t("public_letters.update.title_placeholder")}
				value={text && text.title || letter.title}
				required
				maxlength={TEXT_SCHEMA.properties.title.maxLength}
			/>

			{
				// Pass the text through an <input> to rely on the browser's form
				// input restoration when navigating back.
			}
			<input
				type="hidden"
				name="content"
				value={text && JSON.stringify(text.content)}
			/>

			<trix-toolbar id="content-editor-toolbar" />

			<trix-editor
				id="content-editor"
				toolbar="content-editor-toolbar"
				class="text editor"
				data-content-name="content"
			/>

			<noscript><div class="editor-noscript">
				{t("UPDATE_INITIATIVE_NOSCRIPT")}
			</div></noscript>

			<script>{javascript`
				var Trix = require("trix")
				var slice = Function.call.bind(Array.prototype.slice)
				Trix.config.blockAttributes.heading1.tagName = "h2";

				var form = document.getElementById("public-letter-form")
				var editorEls = slice(form.querySelectorAll("trix-editor"))

				editorEls.forEach(function(editorEl) {
					var contentName = editorEl.getAttribute("data-content-name")

					if (editorEl.editor) initialize()
					else editorEl.addEventListener("trix-initialize", initialize)

					function initialize() {
						var content = form.elements[contentName].value
						content = content ? JSON.parse(content) : null

						if (content) editorEl.editor.loadJSON({
							document: content,
							selectedRange: [0, 0]
						})

						editorEl.loadedDocument = editorEl.editor.getDocument()
					}

					editorEl.addEventListener("trix-file-accept", function(ev) {
						ev.preventDefault()
					})
				})

				window.onbeforeunload = function() {
					if (editorEls.every(function(editorEl) {
						return (
							editorEl.loadedDocument == null ||
							editorEl.loadedDocument === editorEl.editor.getDocument()
						)
					})) return undefined

					return ${t("INITIATIVE_TEXT_UNSAVED")}
				}

				form.addEventListener("submit", function() {
					editorEls.forEach(function(editorEl) {
						var contentName = editorEl.getAttribute("data-content-name")
						var json = JSON.stringify(editorEl.editor.getDocument())
						form.elements[contentName].value = json
					})

					window.onbeforeunload = null
				})
			`}</script>

			<fieldset class="submit-inputs">
				<h3>{t("public_letters.update.language_label")}</h3>

				<fieldset class="language-fields">
					{LANGUAGES.map((lang) => <label class="language-field form-radio">
						<input
							type="radio"
							name="language"
							value={lang}
							checked={textLanguage == lang}
						/>

						{t("IN_" + lang.toUpperCase())}
					</label>)}
				</fieldset>

				<p>{t("public_letters.update.signers_note")}</p>

				<button id="save-letter-button" type="submit" class="green-button">
					{isNew
						? t("public_letters.update.create_button")
						: t("public_letters.update.save_button")
					}
				</button>

				{!isNew ? <a
					href={PublicLetter.slugPath(letter)}
					class="link-button cancel-link"
				>
					{t("public_letters.update.cancel")}
				</a> : null}
			</fieldset>
		</div></center></Form>
	</LetterPage>
}
