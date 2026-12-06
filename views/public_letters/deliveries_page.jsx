/** @jsx Jsx */
var _ = require("root/lib/underscore")
var Jsx = require("j6pack")
var LetterPage = require("./letter_page")
var Config = require("root").config
var I18n = require("root/lib/i18n")
var PublicLetter = require("root/lib/public_letter")
var {Form} = require("../page")
var {Flash} = require("../page")
var GROUPS = ["media", "institution"]
module.exports = DeliveriesPage

function DeliveriesPage(attrs) {
	var {req} = attrs
	var {t} = req
	var {letter} = attrs
	var {flash} = attrs
	var {recipients} = attrs
	var {deliveries} = attrs
	var {replyTo} = attrs
	var {preview} = attrs
	var letterPath = PublicLetter.path(letter)

	var delivered = deliveries.filter((d) => d.sent_at).map((d) => (
		d.recipient_email.toLowerCase()
	))

	return <LetterPage
		page="public-letter-deliveries"
		title={t("public_letters.deliveries.title") + " - " + letter.title}
		letter={letter}
		req={req}
	>
		<section class="primary-section text-section"><center>
			<Flash flash={flash} />

			<p><a href={PublicLetter.slugPath(letter)} class="link-button">
				← {t("public_letters.deliveries.back")}
			</a></p>

			<h2>{t("public_letters.deliveries.title")}</h2>

			<p>{t("public_letters.deliveries.description", {
				from: Config.publicLetterEmail
			})}</p>

			<Form
				req={req}
				method="post"
				action={letterPath + "/deliveries"}
				id="deliveries-form"
			>
				{GROUPS.map((group) => <fieldset class="recipient-group">
					<legend>{t("public_letters.deliveries.group_" + group)}</legend>

					{_.filter(recipients, {group}).map((recipient) => {
						var sent = delivered.includes(recipient.email.toLowerCase())

						return <label class="form-checkbox recipient">
							<input
								type="checkbox"
								name="recipients"
								value={recipient.id}
								disabled={sent}
							/>

							{recipient.name}
							{" "}
							<span class="recipient-email">&lt;{recipient.email}&gt;</span>

							{sent ? <> <span class="sent">
								({t("public_letters.deliveries.already_sent")})
							</span></> : null}
						</label>
					})}
				</fieldset>)}

				<label class="other-emails">
					{t("public_letters.deliveries.other_emails")}

					<textarea
						name="other_emails"
						rows="3"
						placeholder={t("public_letters.deliveries.other_emails_placeholder")}
					/>
				</label>

				{replyTo ? <label class="form-checkbox reply-to">
					<input type="checkbox" name="reply_to" value="true" />

					{t("public_letters.deliveries.reply_to", {email: replyTo})}
				</label> : <p class="hint">
					{t("public_letters.deliveries.reply_to_unavailable")}
				</p>}

				<button type="submit" class="green-button">
					{t("public_letters.deliveries.send_button")}
				</button>
			</Form>

			<section id="delivery-preview" class="delivery-preview">
				<h3>{t("public_letters.deliveries.preview_title")}</h3>

				<p class="preview-subject">
					<strong>{t("public_letters.deliveries.preview_subject")}:</strong>
					{" "}
					{preview.subject}
				</p>

				<pre class="preview-body">{preview.text}</pre>
			</section>

			{deliveries.length > 0 ? <section id="delivery-history">
				<h3>{t("public_letters.deliveries.history_title")}</h3>

				<ul class="deliveries">{deliveries.map((delivery) => <li>
					{delivery.recipient_name}
					{delivery.recipient_name != delivery.recipient_email ? <>
						{" "}<span class="recipient-email">
							&lt;{delivery.recipient_email}&gt;
						</span>
					</> : null}

					{" – "}

					{delivery.sent_at
						? I18n.formatDate("numeric", delivery.sent_at)
						: <span class="error">
							{t("public_letters.deliveries.failed")}
						</span>
					}
				</li>)}</ul>
			</section> : null}
		</center></section>
	</LetterPage>
}
