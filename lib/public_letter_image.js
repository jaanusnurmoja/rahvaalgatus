// Generates the default cover image of a public letter when its administrator
// hasn't uploaded one. The image follows a single standard template: the kind
// ("Avalik kiri"), the title and the number of signers.
//
// Text is rendered with Pango via Sharp's text input using the Aino font
// bundled with Rahvaalgatus, so it doesn't depend on fonts installed on the
// server.
var _ = require("./underscore")
var Path = require("path")
var Sharp = require("sharp")
var I18n = require("./i18n")
var WIDTH = 1200
var HEIGHT = 630
var PADDING = 80
var ACCENT_WIDTH = 16
var TEXT_WIDTH = WIDTH - 2 * PADDING - ACCENT_WIDTH
var TITLE_TOP = 152
var TITLE_MAX_HEIGHT = 276
var TITLE_SIZES = [68, 60, 54, 48, 42, 36]
var TITLE_MAX_LENGTH = 220
var DARK_BLUE = "#124267"
var GREEN = "#12ca80"
var GREY = "#4a555d"
var FONTS = Path.join(__dirname, "..", "public", "assets")
var BOLD_FONT = Path.join(FONTS, "aino-bold.otf")
var REGULAR_FONT = Path.join(FONTS, "aino-regular.otf")
exports.WIDTH = WIDTH
exports.HEIGHT = HEIGHT
exports.TYPE = "image/png"

exports.generate = function*(opts) {
	var lang = opts.language || "et"
	var t = I18n.t.bind(null, lang)
	var count = opts.signatureCount
	var title = opts.title.trim()

	if (title.length > TITLE_MAX_LENGTH)
		title = title.slice(0, TITLE_MAX_LENGTH).replace(/\s+\S*$/, "") + "…"

	var background = yield Sharp(Buffer.from(renderBackground())).png().toBuffer()

	var kind = yield renderText({
		text: t("public_letters.image.kind").toUpperCase(),
		font: "Aino Bold 30",
		fontfile: BOLD_FONT,
		color: GREEN,
		spacing: 0,
		letterSpacing: 6000
	})

	var titleImage
	for (var i = 0; i < TITLE_SIZES.length; ++i) {
		titleImage = yield renderText({
			text: title,
			font: "Aino Bold " + TITLE_SIZES[i],
			fontfile: BOLD_FONT,
			color: DARK_BLUE,
			spacing: Math.round(TITLE_SIZES[i] * 0.12)
		})

		if (titleImage.info.height <= TITLE_MAX_HEIGHT) break
	}

	if (titleImage.info.height > TITLE_MAX_HEIGHT)
		titleImage.data = yield Sharp(titleImage.data).extract({
			left: 0,
			top: 0,
			width: titleImage.info.width,
			height: TITLE_MAX_HEIGHT
		}).png().toBuffer()

	var countImage = yield renderText({
		text: String(count),
		font: "Aino Bold 60",
		fontfile: BOLD_FONT,
		color: GREEN
	})

	var countLabel = yield renderText({
		text: count == 1
			? t("public_letters.image.signer")
			: t("public_letters.image.signers"),
		font: "Aino Regular 30",
		fontfile: REGULAR_FONT,
		color: GREY
	})

	var site = yield renderText({
		text: "rahvaalgatus.ee",
		font: "Aino Bold 28",
		fontfile: BOLD_FONT,
		color: DARK_BLUE
	})

	var left = PADDING + ACCENT_WIDTH
	var bottom = HEIGHT - PADDING
	var countTop = bottom - countImage.info.height
	var countLabelLeft = left + countImage.info.width + 18

	return yield Sharp(background).composite([
		{input: kind.data, left: left, top: PADDING + 4},
		{input: titleImage.data, left: left, top: TITLE_TOP},
		{input: countImage.data, left: left, top: countTop},

		{
			input: countLabel.data,
			left: countLabelLeft,
			top: bottom - countLabel.info.height - 8
		},

		{
			input: site.data,
			left: WIDTH - PADDING - site.info.width,
			top: bottom - site.info.height - 8
		}
	]).png().toBuffer()
}

function renderBackground() {
	return `<svg
		xmlns="http://www.w3.org/2000/svg"
		width="${WIDTH}"
		height="${HEIGHT}"
		viewBox="0 0 ${WIDTH} ${HEIGHT}"
	>
		<rect width="${WIDTH}" height="${HEIGHT}" fill="#f6f6f6" />

		<path
			d="M 40 40 H ${WIDTH - 120} L ${WIDTH - 40} 120 V ${HEIGHT - 40} H 40 Z"
			fill="#ffffff"
		/>

		<path
			d="M ${WIDTH - 120} 40 V 120 H ${WIDTH - 40} Z"
			fill="#e1e1e1"
		/>

		<rect
			x="${PADDING}"
			y="${PADDING}"
			width="${ACCENT_WIDTH - 8}"
			height="${HEIGHT - 2 * PADDING}"
			fill="${GREEN}"
		/>

		<line
			x1="${PADDING + ACCENT_WIDTH}"
			y1="${HEIGHT - PADDING - 96}"
			x2="${WIDTH - PADDING}"
			y2="${HEIGHT - PADDING - 96}"
			stroke="#e1e1e1"
			stroke-width="2"
		/>
	</svg>`
}

function* renderText(opts) {
	var markup = `<span foreground="${opts.color}"` + (
		opts.letterSpacing ? ` letter_spacing="${opts.letterSpacing}"` : ""
	) + `>${escapePango(opts.text)}</span>`

	return yield Sharp({
		text: {
			text: markup,
			font: opts.font,
			fontfile: opts.fontfile,
			width: TEXT_WIDTH,
			wrap: "word",
			spacing: opts.spacing || 0,
			rgba: true
		}
	}).png().toBuffer({resolveWithObject: true})
}

function escapePango(text) {
	return _.escapeHtml(text)
}
