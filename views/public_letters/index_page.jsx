/** @jsx Jsx */
var Jsx = require("j6pack")
var LetterPage = require("./letter_page")
var I18n = require("root/lib/i18n")
var PublicLetter = require("root/lib/public_letter")
var {Flash} = require("../page")
module.exports = IndexPage

function IndexPage(attrs) {
	var {req} = attrs
	var {t} = req
	var {letters} = attrs
	var {ownLetters} = attrs
	var {flash} = attrs

	return <LetterPage
		page="public-letters"
		title={t("public_letters.index.title")}
		req={req}
		headerless
	>
		<section class="primary-section text-section"><center>
			<Flash flash={flash} />

			<h1>{t("public_letters.index.title")}</h1>
			<p class="description">{t("public_letters.index.description")}</p>

			<p class="actions">
				<a href="/public-letters/new" class="green-button">
					{t("public_letters.index.new_button")}
				</a>
			</p>

			{ownLetters.length > 0 ? <section id="own-public-letters">
				<h2>{t("public_letters.index.own_title")}</h2>
				<LettersView t={t} letters={ownLetters} />
			</section> : null}

			<section id="published-public-letters">
				<h2>{t("public_letters.index.published_title")}</h2>

				{letters.length > 0
					? <LettersView t={t} letters={letters} />
					: <p class="empty">{t("public_letters.index.empty")}</p>
				}
			</section>
		</center></section>
	</LetterPage>
}

function LettersView({t, letters}) {
	return <ul class="public-letters">{letters.map((letter) => <li>
		<a href={PublicLetter.slugPath(letter)} class="title">{letter.title}</a>

		{" "}

		{letter.phase == "published" ? <time
			datetime={letter.letter_date.toJSON()}
		>
			{I18n.formatDate("numeric", letter.letter_date)}
		</time> : <span class={"phase-label " + letter.phase}>
			{t("public_letters.phases." + letter.phase)}
		</span>}

		{" · "}

		<span class="signature-count">
			{t("public_letters.signature_count_" + (
				letter.signature_count == 1 ? "one" : "other"
			), {count: letter.signature_count})}
		</span>
	</li>)}</ul>
}
