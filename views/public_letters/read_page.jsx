/** @jsx Jsx */
var _ = require("root/lib/underscore")
var Jsx = require("j6pack")
var LetterPage = require("./letter_page")
var EidView = require("../eid_view")
var I18n = require("root/lib/i18n")
var PublicLetter = require("root/lib/public_letter")
var {Form} = require("../page")
var {FormButton} = require("../page")
var {Flash} = require("../page")
var {javascript} = require("root/lib/jsx")
var {confirm} = require("root/lib/jsx")
module.exports = ReadPage

function ReadPage(attrs) {
	var {req} = attrs
	var {t} = req
	var {user} = req
	var {letter} = attrs
	var {text} = attrs
	var {image} = attrs
	var {flash} = attrs
	var {signers} = attrs
	var {signature} = attrs
	var {thank} = attrs
	var isAdmin = PublicLetter.isAdmin(user, letter)
	var letterPath = PublicLetter.path(letter)
	var letterSlugUrl = PublicLetter.slugUrl(letter)
	var excerpt = text ? PublicLetter.excerpt(text.content) : null

	return <LetterPage
		page="public-letter"
		title={letter.title}
		letter={letter}
		req={req}

		meta={_.filterValues({
			"twitter:card": "summary_large_image",
			"og:title": letter.title,
			"og:url": letterSlugUrl,
			"og:type": "article",
			"og:description": excerpt,
			"description": excerpt,
			"og:image": image && PublicLetter.imageUrl(letter, image),

			// Keep unpublished letters out of search engines. They are reachable
			// only through the access link anyway.
			"robots": letter.phase != "published" ? "noindex, nofollow" : null
		}, Boolean)}
	>
		<script src="/assets/html5.js" />
		{letter.phase == "sign" ? <script src="/assets/hwcrypto.js" /> : null}

		<section class="initiative-section transparent-section"><center>
			<div id="public-letter-sheet" class="initiative-sheet">
				<Flash flash={flash} />

				<PhaseNoticeView
					req={req}
					letter={letter}
					editors={attrs.editors}
					signerCount={signers.length}
				/>

				{text ? <article
					id="public-letter-text"
					class="text trix-text"
					lang={text.language}
				>
					{PublicLetter.renderHtml(text)}
				</article> : null}

				{letter.phase != "edit" ? <SignersView
					t={t}
					letter={letter}
					signers={signers}
					signature={signature}
				/> : null}

				{letter.phase == "sign" ? <SigningView
					req={req}
					letter={letter}
					signature={signature}
					signatureId={attrs.signatureId}
					signatureToken={attrs.signatureToken}
					thank={thank}
				/> : null}

				{letter.phase == "edit" ? <p class="edit-actions">
					<a
						href={letterPath + "/edit"}
						class="green-button"
						id="edit-letter-button"
					>{t("public_letters.read.edit_button")}</a>
				</p> : null}
			</div>

			{isAdmin ? <AdminView
				req={req}
				letter={letter}
				image={image}
				signerCount={signers.length}
				invitations={attrs.invitations}
				deliveryCount={attrs.deliveryCount}
			/> : null}
		</center></section>

		<script>{javascript`
			// Close an open signer info window when clicking elsewhere or pressing
			// Escape.
			var slice = Function.call.bind(Array.prototype.slice)

			function closeSigners(except) {
				slice(document.querySelectorAll("details.signer-info[open]"))
					.forEach(function(el) { if (el !== except) el.open = false })
			}

			document.addEventListener("click", function(ev) {
				var el = ev.target.closest && ev.target.closest("details.signer-info")
				closeSigners(el)
			})

			document.addEventListener("keydown", function(ev) {
				if (ev.key == "Escape") closeSigners(null)
			})
		`}</script>
	</LetterPage>
}

function PhaseNoticeView({req, letter, editors, signerCount}) {
	var {t} = req

	switch (letter.phase) {
		case "edit": return <div class="phase-notice edit">
			<p>{t("public_letters.read.edit_notice")}</p>

			{editors.length > 0 ? <p class="editors">
				{t("public_letters.read.editors")}: {editors.join(", ")}
			</p> : null}
		</div>

		case "sign": return <div class="phase-notice sign">
			<p>{t("public_letters.read.sign_notice")}</p>

			{signerCount == 0 ? <p class="no-signers">
				{t("public_letters.read.sign_notice_empty")}
			</p> : null}
		</div>

		case "published": return <div class="phase-notice published">
			<p>{t("public_letters.read.published_notice", {
				date: I18n.formatDate("numeric", letter.published_at)
			})}</p>
		</div>

		default: throw new RangeError("Invalid phase: " + letter.phase)
	}
}

// The people who've signed the letter are listed under the text. Each name has
// an info icon that opens a small window with the name and birthdate.
function SignersView({t, letter, signers, signature}) {
	return <section id="public-letter-signers" class="signers">
		<h2>{t("public_letters.read.signers_title")}</h2>

		<p class="signer-count">
			{t("public_letters.signature_count_" + (
				signers.length == 1 ? "one" : "other"
			), {count: signers.length})}
		</p>

		{signers.length > 0 ? <ul class="signer-list">{signers.map((signer) => <li
			class={"signer" + (
				signature && signature.id == signer.id ? " mine" : ""
			)}
		>
			<details class="signer-info">
				<summary
					title={t("public_letters.read.signer_info")}
					aria-label={t("public_letters.read.signer_info")}
				>
					<span class="info-icon" aria-hidden="true">i</span>
				</summary>

				<div class="signer-popup" role="dialog">
					<strong class="signer-name">{signer.name}</strong>

					{signer.birthdate ? <span class="signer-birthdate">
						{t("public_letters.read.birthdate")}:
						{" "}
						<time datetime={I18n.formatDate("iso", signer.birthdate)}>
							{I18n.formatDate("numeric", signer.birthdate)}
						</time>
					</span> : null}
				</div>
			</details>

			{" "}
			<span class="name">{signer.name}</span>
			{" "}
		</li>)}</ul> : <p class="empty">
			{t("public_letters.read.no_signers")}
		</p>}
	</section>
}

function SigningView(attrs) {
	var {req} = attrs
	var {t} = req
	var {letter} = attrs
	var {signature} = attrs
	var {thank} = attrs
	var letterPath = PublicLetter.path(letter)
	var signaturePath = letterPath + "/signatures/" + attrs.signatureId
	var query = "?token=" + attrs.signatureToken

	if (signature) return <section id="public-letter-signed" class="signing">
		{thank ? <h2>{t("public_letters.read.thanks_title")}</h2> : null}

		<p>{t("public_letters.read.signed_description", {name: signature.name})}</p>

		<p class="signature-actions">
			<a
				class="link-button download-button"
				href={signaturePath + ".asice" + query}
				download
			>{t("public_letters.read.download_signature")}</a>

			<FormButton
				req={req}
				formClass="revoke-button"
				class="link-button"
				action={signaturePath + query}
				onclick={confirm(t("public_letters.read.revoke_confirmation"))}
				name="_method"
				value="delete"
			>{t("public_letters.read.revoke_button")}</FormButton>
		</p>
	</section>

	return <section id="public-letter-signing" class="signing">
		<h2>{t("public_letters.read.signing_title")}</h2>
		<p>{t("public_letters.read.signing_description")}</p>

		<EidView
			t={t}
			centered
			csrfToken={req.csrfToken}
			url={letterPath + "/signatures"}
			id="create-signature-view"
			action="sign"
			buttonClass="green-button"
			submit={t("public_letters.read.sign_button")}
			pending={t("public_letters.read.signing")}
			done={t("public_letters.read.signed")}
		/>
	</section>
}

function AdminView(attrs) {
	var {req} = attrs
	var {t} = req
	var {letter} = attrs
	var {image} = attrs
	var {invitations} = attrs
	var {signerCount} = attrs
	var letterPath = PublicLetter.path(letter)

	return <aside id="letter-admin" class="letter-admin">
		<h2>{t("public_letters.admin.title")}</h2>

		{letter.phase == "published" ? <section class="admin-section">
			<h3>{t("public_letters.admin.delivery_title")}</h3>
			<p>{t("public_letters.admin.delivery_description")}</p>

			{attrs.deliveryCount > 0 ? <p class="delivery-count">
				{t("public_letters.admin.delivered_count", {
					count: attrs.deliveryCount
				})}
			</p> : null}

			<a href={letterPath + "/deliveries"} class="green-button">
				{t("public_letters.admin.delivery_button")}
			</a>
		</section> : <>
			<section class="admin-section">
				<h3>{t("public_letters.admin.access_title")}</h3>
				<p>{t("public_letters.admin.access_description_" + letter.phase)}</p>

				<input
					type="text"
					class="access-link"
					readonly
					value={PublicLetter.accessUrl(letter)}
					onclick="this.select()"
				/>

				<FormButton
					req={req}
					class="link-button"
					action={letterPath}
					name="access"
					value="reset"
					onclick={confirm(t("public_letters.admin.access_reset_confirmation"))}
				>{t("public_letters.admin.access_reset")}</FormButton>
			</section>

			<section class="admin-section">
				<h3>{t("public_letters.admin.invite_title")}</h3>
				<p>{t("public_letters.admin.invite_description_" + letter.phase)}</p>

				<Form
					req={req}
					method="post"
					action={letterPath + "/invitations"}
					id="invitations-form"
				>
					<label>
						{t("public_letters.admin.invite_emails")}

						<textarea
							name="emails"
							rows="3"
							required
							placeholder={t("public_letters.admin.invite_emails_placeholder")}
						/>
					</label>

					<label>
						{t("public_letters.admin.invite_message")}
						<textarea name="message" rows="3" maxlength="2000" />
					</label>

					<button type="submit" class="blue-button">
						{t("public_letters.admin.invite_button")}
					</button>
				</Form>

				{invitations.length > 0 ? <details class="invitations">
					<summary>{t("public_letters.admin.invited_title", {
						count: invitations.length
					})}</summary>

					<ul>{invitations.map((invitation) => <li>
						{invitation.email}
						{" "}
						<span class="invitation-meta">
							({t("public_letters.phases." + invitation.phase)}
							{invitation.sent_at ? "" : ", " + t("public_letters.admin.not_sent")})
						</span>
					</li>)}</ul>
				</details> : null}
			</section>
		</>}

		<section class="admin-section">
			<h3>{t("public_letters.admin.image_title")}</h3>
			<ImageView req={req} letter={letter} image={image} />
		</section>

		{letter.phase != "published" ? <section class="admin-section">
			<h3>{t("public_letters.admin.phase_title")}</h3>

			{letter.phase == "edit" ? <>
				<p>{t("public_letters.admin.start_signing_description")}</p>

				<FormButton
					req={req}
					id="start-signing-button"
					class="green-button"
					action={letterPath}
					name="phase"
					value="sign"
					onclick={confirm(t("public_letters.admin.start_signing_confirmation"))}
				>{t("public_letters.admin.start_signing_button")}</FormButton>
			</> : null}

			{letter.phase == "sign" ? <>
				<p>{t("public_letters.admin.publish_description")}</p>

				<FormButton
					req={req}
					id="publish-letter-button"
					class="green-button"
					action={letterPath}
					name="phase"
					value="published"
					disabled={signerCount == 0}
					onclick={confirm(t("public_letters.admin.publish_confirmation"))}
				>{t("public_letters.admin.publish_button")}</FormButton>

				{signerCount == 0 ? <>
					<p>{t("public_letters.admin.back_to_editing_description")}</p>

					<FormButton
						req={req}
						id="back-to-editing-button"
						class="link-button"
						action={letterPath}
						name="phase"
						value="edit"
					>{t("public_letters.admin.back_to_editing_button")}</FormButton>
				</> : <p class="hint">
					{t("public_letters.admin.back_to_editing_blocked")}
				</p>}
			</> : null}

			<FormButton
				req={req}
				id="delete-letter-button"
				formClass="delete-letter"
				class="link-button red"
				action={letterPath}
				name="_method"
				value="delete"
				onclick={confirm(t("public_letters.admin.delete_confirmation"))}
			>{t("public_letters.admin.delete_button")}</FormButton>
		</section> : null}
	</aside>
}

function ImageView({req, letter, image}) {
	var {t} = req
	var letterPath = PublicLetter.path(letter)
	var uploaded = image && !image.generated

	return <>
		{image ? <figure class="cover-image">
			<img
				src={PublicLetter.imagePath(letter, image)}
				alt={t("public_letters.admin.image_alt")}
			/>

			{uploaded && (image.author_name || image.author_url) ? <figcaption>
				{t("INITIATIVE_IMAGE_AUTHOR_IS")}:
				{" "}
				{image.author_name || image.author_url}
			</figcaption> : null}

			{!uploaded ? <figcaption>
				{t("public_letters.admin.image_generated")}
			</figcaption> : null}
		</figure> : <p>{t("public_letters.admin.image_generated_on_publish")}</p>}

		<Form
			req={req}
			method="put"
			enctype="multipart/form-data"
			action={letterPath + "/image"}
			id="public-letter-image-form"
		>
			<label>
				{uploaded
					? t("INITIATIVE_IMAGE_REPLACE_IMAGE")
					: t("INITIATIVE_IMAGE_ADD_IMAGE")
				}

				<input type="file" name="image" accept="image/jpeg, image/png" />
			</label>

			<label>
				{t("INITIATIVE_IMAGE_AUTHOR_NAME_LABEL")}

				<input
					type="text"
					name="author_name"
					maxlength="100"
					value={uploaded ? image.author_name : null}
				/>
			</label>

			<label>
				{t("INITIATIVE_IMAGE_AUTHOR_URL_LABEL")}

				<input
					type="url"
					name="author_url"
					maxlength="1024"
					value={uploaded ? image.author_url : null}
				/>
			</label>

			<button type="submit" class="blue-button">
				{t("public_letters.admin.image_save")}
			</button>
		</Form>

		{uploaded ? <FormButton
			req={req}
			formClass="delete-image"
			class="link-button"
			action={letterPath + "/image"}
			name="_method"
			value="delete"
			onclick={confirm(t("INITIATIVE_IMAGE_CONFIRM_REMOVAL"))}
		>{t("INITIATIVE_IMAGE_REMOVE_IMAGE")}</FormButton> : null}
	</>
}
