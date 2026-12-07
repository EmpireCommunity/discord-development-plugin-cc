// A small JSON Schema validator for the subset this server uses (draft 2020-12 keywords).
//
// Supported: type, enum, const, properties, required, additionalProperties (boolean or schema),
// patternProperties, propertyNames, minProperties, maxProperties, items, minItems, maxItems,
// uniqueItems, minLength, maxLength, pattern, minimum, maximum, anyOf, oneOf, $ref ("#/$defs/...")
// and format "uri" (http or https URL). Annotations such as description and examples are ignored.
// Tool input schemas and schema/discord.app.schema.json are written against this subset.

const MAX_ERRORS = 25;

function typeOf(value) {
	if (value === null) return 'null';
	if (Array.isArray(value)) return 'array';
	if (Number.isInteger(value)) return 'integer';
	return typeof value;
}

function matchesType(value, type) {
	const actual = typeOf(value);
	if (type === 'number') return actual === 'number' || actual === 'integer';
	return actual === type;
}

function resolveRef(root, ref) {
	if (!ref.startsWith('#/')) throw new Error(`Unsupported $ref: ${ref}`);
	let node = root;
	for (const part of ref.slice(2).split('/')) node = node?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
	if (!node) throw new Error(`Unresolved $ref: ${ref}`);
	return node;
}

function stableJson(value) {
	if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
	if (value && typeof value === 'object') {
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
			.join(',')}}`;
	}
	return JSON.stringify(value);
}

function isUri(value) {
	try {
		const url = new URL(value);
		return url.protocol === 'https:' || url.protocol === 'http:';
	} catch {
		return false;
	}
}

function show(value) {
	const text = JSON.stringify(value);
	return text && text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

function check(schema, value, path, root, errors) {
	if (errors.length >= MAX_ERRORS || schema === true || schema === undefined) return;
	if (schema === false) {
		errors.push(`${path}: is not allowed`);
		return;
	}
	if (schema.$ref) {
		check(resolveRef(root, schema.$ref), value, path, root, errors);
		return;
	}
	if (schema.anyOf || schema.oneOf) {
		const branches = schema.anyOf ?? schema.oneOf;
		const results = branches.map((branch) => {
			const branchErrors = [];
			check(branch, value, path, root, branchErrors);
			return branchErrors;
		});
		const passing = results.filter((r) => r.length === 0).length;
		if (passing === 0) {
			// Report the branch with the fewest errors; it is usually the intended one.
			const best = results.reduce((a, b) => (b.length < a.length ? b : a));
			errors.push(...best.slice(0, MAX_ERRORS - errors.length));
			return;
		}
		if (schema.oneOf && passing > 1) errors.push(`${path}: matches more than one allowed form`);
	}
	if (schema.type !== undefined) {
		const types = Array.isArray(schema.type) ? schema.type : [schema.type];
		if (!types.some((t) => matchesType(value, t))) {
			errors.push(`${path}: must be ${types.join(' or ')} (got ${typeOf(value)})`);
			return;
		}
	}
	if (schema.const !== undefined && stableJson(schema.const) !== stableJson(value)) {
		errors.push(`${path}: must be ${show(schema.const)}`);
	}
	if (schema.enum && !schema.enum.some((option) => stableJson(option) === stableJson(value))) {
		errors.push(`${path}: must be one of ${schema.enum.map(show).join(', ')} (got ${show(value)})`);
	}
	if (typeof value === 'string') {
		const length = [...value].length;
		if (schema.minLength !== undefined && length < schema.minLength) errors.push(`${path}: must have at least ${schema.minLength} characters`);
		if (schema.maxLength !== undefined && length > schema.maxLength) errors.push(`${path}: must have at most ${schema.maxLength} characters`);
		if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) errors.push(`${path}: must match ${schema.pattern} (got ${show(value)})`);
		if (schema.format === 'uri' && !isUri(value)) errors.push(`${path}: must be an http(s) URL (got ${show(value)})`);
	}
	if (typeof value === 'number') {
		if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: must be >= ${schema.minimum}`);
		if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: must be <= ${schema.maximum}`);
	}
	if (Array.isArray(value)) {
		if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path}: must have at least ${schema.minItems} items`);
		if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path}: must have at most ${schema.maxItems} items`);
		if (schema.uniqueItems) {
			const seen = new Set();
			for (const item of value) {
				const key = stableJson(item);
				if (seen.has(key)) {
					errors.push(`${path}: items must be unique (duplicate ${show(item)})`);
					break;
				}
				seen.add(key);
			}
		}
		if (schema.items !== undefined) value.forEach((item, index) => check(schema.items, item, `${path}[${index}]`, root, errors));
	}
	if (typeOf(value) === 'object') {
		const keys = Object.keys(value);
		if (schema.minProperties !== undefined && keys.length < schema.minProperties) errors.push(`${path}: must have at least ${schema.minProperties} properties`);
		if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) errors.push(`${path}: must have at most ${schema.maxProperties} properties`);
		for (const key of schema.required ?? []) if (!(key in value)) errors.push(`${path}: missing required property "${key}"`);
		const patterns = Object.entries(schema.patternProperties ?? {}).map(([pattern, sub]) => [new RegExp(pattern, 'u'), sub]);
		for (const key of keys) {
			const childPath = `${path}.${key}`;
			if (schema.propertyNames) check(schema.propertyNames, key, `${path} key "${key}"`, root, errors);
			let matched = false;
			if (schema.properties && Object.hasOwn(schema.properties, key)) {
				matched = true;
				check(schema.properties[key], value[key], childPath, root, errors);
			}
			for (const [regex, sub] of patterns) {
				if (regex.test(key)) {
					matched = true;
					check(sub, value[key], childPath, root, errors);
				}
			}
			if (!matched && schema.additionalProperties !== undefined) {
				if (schema.additionalProperties === false) errors.push(`${childPath}: unknown property`);
				else check(schema.additionalProperties, value[key], childPath, root, errors);
			}
		}
	}
}

/** Returns a list of "path: problem" strings; empty when valid. */
export function validate(schema, value, rootName = '$') {
	const errors = [];
	check(schema, value, rootName, schema, errors);
	return errors;
}

export { stableJson };
