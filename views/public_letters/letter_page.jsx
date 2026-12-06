/** @jsx Jsx */
var Jsx = require("j6pack")
var Page = require("../page")
var I18n = require("root/lib/i18n")
var PublicLetter = require("root/lib/public_letter")
module.exports = LetterPage

// Reuses the initiative page styles for the header and the paper-like sheet,
// so public letters look like a part of the same portal.
function LetterPage(attrs, children) {
	var {req} = attrs
	var {t} = req
	var {letter} = attrs
	var headerless = attrs.headerless || letter == null || letter.id == null

	return <Page
		{...attrs}
		class={"initiative-page public-letter-page " + (attrs.class || "")}
	>
		{!headerless ? <header id="initiative-header">
			<center>
				<span class="destination">{t("public_letters.kind")}</span>

				<h1>
					{req.method != "GET" || !/^\/[^/]+$/.test(req.path) ? <a
						href={PublicLetter.slugPath(letter)}
					>{letter.title}</a> : letter.title}
				</h1>

				{letter.phase == "published" ? <time
					datetime={letter.letter_date.toJSON()}
				>
					{I18n.formatDate("numeric", letter.letter_date)}
				</time> : <span class={"phase-label " + letter.phase}>
					{t("public_letters.phases." + letter.phase)}
				</span>}
			</center>
		</header> : null}

		{children}
	</Page>
}
