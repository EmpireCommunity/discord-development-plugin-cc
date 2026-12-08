// Secret loading: <NAME> or <NAME>_FILE, never both. Uses a throwaway variable name and a temp file.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterEach, test } from 'node:test';
import { requireSecret } from '../src/config.ts';

const NAME = 'TEMPLATE_TEST_SECRET';
const dir = mkdtempSync(join(tmpdir(), 'secret-test-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

afterEach(() => {
	delete process.env[NAME];
	delete process.env[`${NAME}_FILE`];
});

test('reads the variable', () => {
	process.env[NAME] = ' value-from-env \n';
	assert.equal(requireSecret(NAME), 'value-from-env');
});

test('reads <NAME>_FILE and trims the trailing newline', () => {
	const file = join(dir, 'secret');
	writeFileSync(file, 'value-from-file\n');
	process.env[`${NAME}_FILE`] = file;
	assert.equal(requireSecret(NAME), 'value-from-file');
});

test('refuses both forms at once, a missing file and an empty file, without echoing values', () => {
	const file = join(dir, 'both');
	writeFileSync(file, 'file-value');
	process.env[NAME] = 'env-value';
	process.env[`${NAME}_FILE`] = file;
	assert.throws(() => requireSecret(NAME), (error: Error) => /not both/.test(error.message) && !/(env|file)-value/.test(error.message));
	delete process.env[NAME];

	process.env[`${NAME}_FILE`] = join(dir, 'missing');
	assert.throws(() => requireSecret(NAME), /cannot read/);

	const empty = join(dir, 'empty');
	writeFileSync(empty, '\n');
	process.env[`${NAME}_FILE`] = empty;
	assert.throws(() => requireSecret(NAME), /is empty/);
});

test('missing everywhere says how to fix it', () => {
	assert.throws(() => requireSecret(NAME), new RegExp(`${NAME}_FILE`));
});
