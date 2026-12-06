CREATE TABLE public_letters (
	id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
	uuid TEXT NOT NULL,
	user_id INTEGER NOT NULL,
	phase TEXT NOT NULL DEFAULT 'edit',
	title TEXT NOT NULL,
	slug TEXT,
	language TEXT NOT NULL DEFAULT 'et',
	access_token BLOB NOT NULL DEFAULT (randomblob(16)),
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	signing_started_at TEXT,
	published_at TEXT,
	letter_date TEXT,
	text TEXT,
	text_type TEXT,
	text_sha256 BLOB,
	signature_count INTEGER NOT NULL DEFAULT 0,

	FOREIGN KEY (user_id) REFERENCES users (id),

	CONSTRAINT uuid_length CHECK (length(uuid) == 36),
	CONSTRAINT phase_value CHECK (phase IN ('edit', 'sign', 'published')),
	CONSTRAINT title_length CHECK (length(title) > 0),
	CONSTRAINT slug_length CHECK (length(slug) > 0),
	CONSTRAINT language_format CHECK (language GLOB '[a-z][a-z]'),
	CONSTRAINT access_token_length CHECK (length(access_token) >= 16),
	CONSTRAINT created_at_format CHECK (created_at GLOB '*-*-*T*:*:*Z'),
	CONSTRAINT updated_at_format CHECK (updated_at GLOB '*-*-*T*:*:*Z'),

	CONSTRAINT signing_started_at_format
	CHECK (signing_started_at GLOB '*-*-*T*:*:*Z'),

	CONSTRAINT published_at_format CHECK (published_at GLOB '*-*-*T*:*:*Z'),
	CONSTRAINT letter_date_format CHECK (letter_date GLOB '*-*-*T*:*:*Z'),
	CONSTRAINT text_type_length CHECK (length(text_type) > 0),
	CONSTRAINT text_sha256_length CHECK (length(text_sha256) = 32),
	CONSTRAINT signature_count_nonnegative CHECK (signature_count >= 0),

	CONSTRAINT text_when_not_editing
	CHECK ((text IS NULL) = (phase = 'edit')),

	CONSTRAINT text_type_with_text
	CHECK ((text IS NULL) = (text_type IS NULL)),

	CONSTRAINT text_sha256_with_text
	CHECK ((text IS NULL) = (text_sha256 IS NULL)),

	CONSTRAINT signing_started_at_when_not_editing
	CHECK ((signing_started_at IS NULL) = (phase = 'edit')),

	CONSTRAINT published_at_when_published
	CHECK ((published_at IS NULL) = (phase != 'published')),

	CONSTRAINT letter_date_when_published
	CHECK ((letter_date IS NULL) = (phase != 'published'))
);

CREATE UNIQUE INDEX index_public_letters_on_uuid ON public_letters (uuid);
CREATE INDEX index_public_letters_on_user_id ON public_letters (user_id);

CREATE INDEX index_public_letters_on_published_at
ON public_letters (published_at DESC)
WHERE published_at IS NOT NULL;

CREATE TABLE public_letter_texts (
	id INTEGER PRIMARY KEY NOT NULL,
	letter_id INTEGER NOT NULL,
	user_id INTEGER NOT NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	title TEXT NOT NULL,
	content BLOB NOT NULL,
	content_type TEXT NOT NULL,
	language TEXT NOT NULL DEFAULT 'et',

	FOREIGN KEY (letter_id) REFERENCES public_letters (id) ON DELETE CASCADE,
	FOREIGN KEY (user_id) REFERENCES users (id),

	CONSTRAINT created_at_format CHECK (created_at GLOB '*-*-*T*:*:*Z'),
	CONSTRAINT title_length CHECK (length(title) > 0),
	CONSTRAINT content_type_length CHECK (length(content_type) > 0),
	CONSTRAINT language_format CHECK (language GLOB '[a-z][a-z]')
);

CREATE INDEX index_public_letter_texts_on_letter_id_and_created_at
ON public_letter_texts (letter_id, created_at);

CREATE INDEX index_public_letter_texts_on_user_id
ON public_letter_texts (user_id);

CREATE TABLE public_letter_signables (
	id INTEGER PRIMARY KEY NOT NULL,
	letter_id INTEGER NOT NULL,
	country TEXT NOT NULL,
	personal_id TEXT NOT NULL,
	token BLOB UNIQUE NOT NULL DEFAULT (randomblob(12)),
	method TEXT NOT NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	xades TEXT NOT NULL,
	signed INTEGER NOT NULL DEFAULT 0,
	timestamped INTEGER NOT NULL DEFAULT 0,
	error TEXT,
	eid_session TEXT,

	FOREIGN KEY (letter_id) REFERENCES public_letters (id) ON DELETE CASCADE,

	CONSTRAINT country_format CHECK (country GLOB '[A-Z][A-Z]'),
	CONSTRAINT personal_id_length CHECK (length(personal_id) > 0),
	CONSTRAINT token_length CHECK (length(token) > 0),
	CONSTRAINT method_length CHECK (length(method) > 0),
	CONSTRAINT xades_length CHECK (length(xades) > 0),
	CONSTRAINT created_at_format CHECK (created_at GLOB '*-*-*T*:*:*Z'),
	CONSTRAINT updated_at_format CHECK (updated_at GLOB '*-*-*T*:*:*Z'),

	CONSTRAINT eid_session_json
	CHECK (eid_session IS NULL OR json_valid(eid_session))
);

CREATE INDEX index_public_letter_signables_on_letter_id
ON public_letter_signables (letter_id);

CREATE INDEX index_public_letter_signables_on_personal_id_and_created_at
ON public_letter_signables (personal_id, created_at);

CREATE TABLE public_letter_signatures (
	id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
	letter_id INTEGER NOT NULL,
	country TEXT NOT NULL,
	personal_id TEXT NOT NULL,
	given_name TEXT NOT NULL,
	surname TEXT NOT NULL,
	token BLOB UNIQUE NOT NULL,
	method TEXT NOT NULL,
	xades TEXT NOT NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

	FOREIGN KEY (letter_id) REFERENCES public_letters (id) ON DELETE CASCADE,

	CONSTRAINT country_format CHECK (country GLOB '[A-Z][A-Z]'),

	CONSTRAINT personal_id_format CHECK (CASE country
		WHEN 'EE' THEN personal_id GLOB
			'[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
		ELSE length(personal_id) > 0
	END),

	CONSTRAINT given_name_length CHECK (length(given_name) > 0),
	CONSTRAINT surname_length CHECK (length(surname) > 0),
	CONSTRAINT token_length CHECK (length(token) > 0),
	CONSTRAINT method_length CHECK (length(method) > 0),
	CONSTRAINT xades_length CHECK (length(xades) > 0),
	CONSTRAINT created_at_format CHECK (created_at GLOB '*-*-*T*:*:*Z'),
	CONSTRAINT updated_at_format CHECK (updated_at GLOB '*-*-*T*:*:*Z')
);

CREATE UNIQUE INDEX index_public_letter_signatures_on_letter_and_personal_id
ON public_letter_signatures (letter_id, country, personal_id);

CREATE INDEX index_public_letter_signatures_on_country_and_personal_id
ON public_letter_signatures (country, personal_id);

CREATE TRIGGER add_public_letter_signature_count_on_signature_create
AFTER INSERT ON public_letter_signatures
FOR EACH ROW BEGIN
	UPDATE public_letters SET signature_count = signature_count + 1
	WHERE id = NEW.letter_id;
END;

CREATE TRIGGER sub_public_letter_signature_count_on_signature_delete
AFTER DELETE ON public_letter_signatures
FOR EACH ROW BEGIN
	UPDATE public_letters SET signature_count = signature_count - 1
	WHERE id = OLD.letter_id;
END;

CREATE TABLE public_letter_invitations (
	id INTEGER PRIMARY KEY NOT NULL,
	letter_id INTEGER NOT NULL,
	email TEXT COLLATE NOCASE NOT NULL,
	phase TEXT NOT NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	created_by_id INTEGER NOT NULL,
	sent_at TEXT,

	FOREIGN KEY (letter_id) REFERENCES public_letters (id) ON DELETE CASCADE,
	FOREIGN KEY (created_by_id) REFERENCES users (id),

	CONSTRAINT email_format CHECK (email GLOB '*?@?*'),
	CONSTRAINT phase_value CHECK (phase IN ('edit', 'sign')),
	CONSTRAINT created_at_format CHECK (created_at GLOB '*-*-*T*:*:*Z'),
	CONSTRAINT sent_at_format CHECK (sent_at GLOB '*-*-*T*:*:*Z')
);

CREATE INDEX index_public_letter_invitations_on_letter_id
ON public_letter_invitations (letter_id);

CREATE TABLE public_letter_images (
	letter_id INTEGER PRIMARY KEY NOT NULL,
	data BLOB NOT NULL,
	type TEXT NOT NULL,
	preview BLOB NOT NULL,
	generated INTEGER NOT NULL DEFAULT 0,
	author_name TEXT,
	author_url TEXT,
	uploaded_by_id INTEGER,
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),

	FOREIGN KEY (letter_id) REFERENCES public_letters (id) ON DELETE CASCADE,
	FOREIGN KEY (uploaded_by_id) REFERENCES users (id),

	CONSTRAINT data_length CHECK (length(data) > 0),
	CONSTRAINT type_length CHECK (length(type) > 0),
	CONSTRAINT preview_length CHECK (length(preview) > 0),
	CONSTRAINT updated_at_format CHECK (updated_at GLOB '*-*-*T*:*:*Z'),

	CONSTRAINT uploaded_by_unless_generated
	CHECK (generated OR uploaded_by_id IS NOT NULL)
);

CREATE TABLE public_letter_deliveries (
	id INTEGER PRIMARY KEY NOT NULL,
	letter_id INTEGER NOT NULL,
	recipient_id TEXT,
	recipient_name TEXT NOT NULL,
	recipient_email TEXT COLLATE NOCASE NOT NULL,
	reply_to TEXT,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	created_by_id INTEGER NOT NULL,
	sent_at TEXT,
	error TEXT,

	FOREIGN KEY (letter_id) REFERENCES public_letters (id) ON DELETE CASCADE,
	FOREIGN KEY (created_by_id) REFERENCES users (id),

	CONSTRAINT recipient_id_length CHECK (length(recipient_id) > 0),
	CONSTRAINT recipient_name_length CHECK (length(recipient_name) > 0),
	CONSTRAINT recipient_email_format CHECK (recipient_email GLOB '*?@?*'),
	CONSTRAINT reply_to_format CHECK (reply_to GLOB '*?@?*'),
	CONSTRAINT created_at_format CHECK (created_at GLOB '*-*-*T*:*:*Z'),
	CONSTRAINT sent_at_format CHECK (sent_at GLOB '*-*-*T*:*:*Z')
);

CREATE INDEX index_public_letter_deliveries_on_letter_id
ON public_letter_deliveries (letter_id);
