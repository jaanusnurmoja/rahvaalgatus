/** @jsx Jsx */
var Jsx = require("j6pack")
var LetterPage = require("../letter_page")

module.exports = function({req, t, letter, method, verificationCode}) {
	return <LetterPage
		page="creating-public-letter-signature"
		title={t("creating_initiative_signature_page.title") + " - " + letter.title}
		letter={letter}
		req={req}
	>
		<section id="verification-code" class="primary-section text-section">
			<center>{
				method == "mobile-id" || method == "smart-id" ? <p>
					<strong>
						{t("creating_initiative_signature_page.verification_code")}:
						{" "}
						{verificationCode}
					</strong>

					<br />

					{method == "mobile-id"
						? t("creating_initiative_signature_page.mobile_id.verification_code_description")
						: t("creating_initiative_signature_page.smart_id.verification_code_description")
					}
				</p> : null
			}</center>
		</section>
	</LetterPage>
}
