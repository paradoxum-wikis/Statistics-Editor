// https://github.com/paradoxum-wikis/neowbunto/commit/8655fed87bcdfd3c3d6ffa4289308f50d0b07e20
// @ts-nocheck
// nil is undefined and several results are one JS array
// each char of a string is one UTF-8 byte so lengths and order match Lua

class LuaError extends Error {
	constructor(value) {
		super(decode(String(value)));
		this.value = value;
	}
}

// errors get the position that they have in the minified module
const POSITION = "Module:Neowbunto:1: ";

function fail(message) {
	throw new LuaError(POSITION + message);
}

// not a LuaError so pcall cannot hide it
function unsupported(what) {
	throw new Error(what + " is not supported by js_runtime.js");
}

// shared until the first write
const NO_LIST = [undefined];
const NO_HASH = new Map();

class Table {
	// list[0] is unused and the last item is never nil
	constructor(list = NO_LIST, hash = NO_HASH) {
		this.list = list;
		this.hash = hash;
		this.host = false;
	}

	get(key) {
		if (typeof key === "number" && key > 0 && key < this.list.length) {
			const value = this.list[key];
			if (value !== undefined) return value;
		}
		return this.hash.get(key);
	}

	set(key, value) {
		const { list } = this;
		if (typeof key === "number") {
			if (key === list.length) {
				if (value !== undefined) this.push(value);
				return this;
			}
			if (key > 0 && key < list.length && Number.isInteger(key)) {
				list[key] = value;
				if (value === undefined) trimList(list);
				return this;
			}
			if (key !== key) fail("table index is NaN");
		}
		if (key === undefined) fail("table index is nil");
		// cleared keys stay so that pairs can clear while it runs
		if (value !== undefined || this.hash.has(key)) {
			if (this.hash === NO_HASH) this.hash = new Map();
			this.hash.set(key, value);
		}
		return this;
	}

	push(value) {
		if (this.list === NO_LIST) this.list = [undefined, value];
		else this.list.push(value);
		if (this.hash === NO_HASH) return;
		const { list, hash } = this;
		for (let next; (next = hash.get(list.length)) !== undefined;) {
			hash.set(list.length, undefined);
			list.push(next);
		}
	}
}

function trimList(list) {
	while (list.length > 1 && list[list.length - 1] === undefined) list.pop();
	return list;
}

function listOf(list) {
	return new Table(trimList(list));
}

function index(object, key) {
	if (object instanceof Table) return object.get(key);
	return badIndex(object);
}

function field(object, key) {
	if (object instanceof Table) return object.hash.get(key);
	return badIndex(object);
}

function setIndex(object, key, value) {
	if (object instanceof Table) object.set(key, value);
	else badIndex(object);
}

function badIndex(object) {
	if (typeof object === "string") unsupported("indexing a string");
	fail(`attempt to index a ${type(object)} value`);
}

function method(object, name, ...args) {
	const callee = field(object, name);
	if (callee === undefined)
		fail(`attempt to call method '${name}' (a nil value)`);
	// functions of the host get no self
	return object.host ? callee(...args) : callee(object, ...args);
}

function self(value) {
	if (typeof value === "string") return value;
	if (value instanceof Table)
		unsupported("a table method named like a string method");
	return fail(`attempt to index a ${type(value)} value`);
}

function length(value) {
	if (value instanceof Table) return value.list.length - 1;
	if (typeof value === "string") return value.length;
	return fail(`attempt to get length of a ${type(value)} value`);
}

function ipairs(table) {
	return checkTable(table, "ipairs").list;
}

// callers skip nil values
function pairs(table) {
	const { list, hash } = checkTable(table, "pairs");
	if (list.length === 1) return hash;
	return hash === NO_HASH ? list.entries() : [...list.entries(), ...hash];
}

function checkTable(value, name) {
	if (value instanceof Table) return value;
	return fail(
		`bad argument #1 to '${name}' (table expected, got ${type(value)})`,
	);
}

function first(result) {
	return result instanceof Array ? result[0] : result;
}

function results(result) {
	return result instanceof Array ? result : [result];
}

function nth(result, i) {
	return result instanceof Array ? result[i] : i === 0 ? result : undefined;
}

function number(value) {
	if (typeof value === "number") return value;
	const converted = typeof value === "string" ? tonumber(value) : undefined;
	if (converted === undefined)
		fail(`attempt to perform arithmetic on a ${type(value)} value`);
	return converted;
}

function mod(a, b) {
	return a - Math.floor(a / b) * b;
}

function pow(a, b) {
	// C has 1 where JS has NaN
	if (a === 1 || (a === -1 && Math.abs(b) === Infinity)) return 1;
	return a ** b;
}

function lt(a, b) {
	return comparable(a, b) && a < b;
}

function le(a, b) {
	return comparable(a, b) && a <= b;
}

function gt(a, b) {
	return comparable(b, a) && a > b;
}

function ge(a, b) {
	return comparable(b, a) && a >= b;
}

function comparable(a, b) {
	if (typeof a === "number" && typeof b === "number") return true;
	if (typeof a === "string" && typeof b === "string") return true;
	const [left, right] = [type(a), type(b)];
	if (left === right) return fail(`attempt to compare two ${left} values`);
	return fail(`attempt to compare ${left} with ${right}`);
}

function text(value) {
	if (typeof value === "string") return value;
	if (typeof value === "number") return numberText(value);
	return fail(`attempt to concatenate a ${type(value)} value`);
}

function numberText(n) {
	const short = String(n);
	// JS prints the shortest digits and up to 14 of them are the same
	if (short.length < 15 && Math.abs(n) >= 1e-4 && n - n === 0) return short;
	return general(n, 14);
}

function notFinite(n) {
	// x86 sets the sign of the NaN that arithmetic makes
	return n !== n ? "-nan" : n < 0 ? "-inf" : "inf";
}

// JS rounds exact ties away from zero but C rounds them to even
function tieToEven(rounded, truncated) {
	return "13579".includes(rounded.at(-1)) ? truncated : rounded;
}

function fixed(n, digits) {
	if (n - n !== 0) return notFinite(n);
	if (Object.is(n, -0)) return "-" + fixed(0, digits);
	// toFixed switches to exponents there
	if (Math.abs(n) >= 1e21)
		return BigInt(n) + (digits ? "." + "0".repeat(digits) : "");
	const rounded = n.toFixed(digits);
	// only halves of the last digit are odd here
	if (Math.abs(n * 2 ** (digits + 1)) % 2 !== 1) return rounded;
	return tieToEven(rounded, n.toFixed(digits + 1).slice(0, digits ? -1 : -2));
}

function general(n, precision) {
	if (n - n !== 0) return notFinite(n);
	if (n === 0) return Object.is(n, -0) ? "-0" : "0";
	let [digits, exponent] = n.toExponential(precision - 1).split("e");
	const [longer] = n.toExponential(precision).split("e");
	if (
		longer.endsWith("5") &&
		n.toExponential(99).startsWith(longer + "0".repeat(99 - precision))
	)
		digits = tieToEven(digits, longer.slice(0, -1));
	if (exponent >= -4 && exponent < precision)
		return String(Number(digits + "e" + exponent));
	digits = digits.replace(/\.?0+$/, "");
	return `${digits}e${exponent[0]}${exponent.slice(1).padStart(2, "0")}`;
}

const DECIMAL = /^[\t-\r ]*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[\t-\r ]*$/;
// strtod reads these too
const OTHER =
	/^[\t-\r ]*([+-]?)(?:(inf(?:inity)?)|(nan)|0x(?=\.?[\da-f])([\da-f]*)\.?([\da-f]*)(?:p([+-]?\d+))?)[\t-\r ]*$/i;

function tonumber(value, base) {
	if (base !== undefined) unsupported("tonumber with a base");
	if (typeof value === "number") return value;
	if (typeof value !== "string") return undefined;
	if (DECIMAL.test(value)) return Number(value);
	const match = OTHER.exec(value);
	if (!match) return undefined;
	const [, sign, inf, nan, whole, fraction, exponent = 0] = match;
	const size = inf
		? Infinity
		: nan
			? NaN
			: Number("0x" + whole + fraction) * 2 ** (exponent - 4 * fraction.length);
	return sign === "-" ? -size : size;
}

function type(value) {
	if (value === undefined) return "nil";
	return value instanceof Table ? "table" : typeof value;
}

function tostring(value) {
	if (typeof value === "string") return value;
	if (typeof value === "number") return numberText(value);
	if (value === undefined) return "nil";
	if (typeof value === "boolean") return String(value);
	return unsupported("tostring of a " + type(value));
}

function error(message, level = 1) {
	if (level !== 0 && level !== 1) unsupported("error level " + level);
	if (level === 1 && typeof message === "string") fail(message);
	throw new LuaError(message);
}

function pcall(callee, ...args) {
	try {
		return [true, ...results(callee(...args))];
	} catch (thrown) {
		if (thrown instanceof LuaError) return [false, thrown.value];
		if (thrown instanceof RangeError && /call stack/.test(thrown.message))
			return [false, "stack overflow"];
		throw thrown;
	}
}

function next(table, key) {
	let found = key === undefined;
	for (const [k, v] of pairs(checkTable(table, "next"))) {
		if (found && v !== undefined) return [k, v];
		found ||= k === key;
	}
	if (!found) fail("invalid key to 'next'");
}

function setmetatable(table, meta) {
	if (
		table.list !== NO_LIST ||
		table.hash !== NO_HASH ||
		meta.list !== NO_LIST ||
		String([...meta.hash]) !== "__mode,k"
	)
		unsupported("a metatable other than {__mode = 'k'} on an empty table");
	table.hash = new WeakMap();
	return table;
}

function string(value) {
	if (typeof value === "string") return value;
	if (typeof value === "number") return numberText(value);
	return fail(`bad argument (string expected, got ${type(value)})`);
}

const CLASSES = {
	a: "A-Za-z",
	c: "\\x00-\\x1f\\x7f",
	d: "0-9",
	l: "a-z",
	p: "!-/:-@\\[-`{-~",
	s: "\\t-\\r ",
	u: "A-Z",
	w: "0-9A-Za-z",
	x: "0-9A-Fa-f",
};

const patterns = new Map();

function literal(char) {
	return /\w/.test(char)
		? char
		: "\\x" + char.charCodeAt(0).toString(16).padStart(2, "0");
}

function regExp(pattern) {
	const known = patterns.get(pattern);
	if (known) return known;
	const anchored = pattern[0] === "^";
	const positions = [];
	let captures = 0;
	let source = "";
	let i = anchored ? 1 : 0;
	const bad = (what) =>
		unsupported(`${what} in pattern ${JSON.stringify(pattern)}`);

	const escaped = (inSet) => {
		const char = pattern[i++];
		if (char === undefined || /[bfgz0-9]/.test(char)) bad("%" + (char ?? ""));
		const set = CLASSES[char.toLowerCase()];
		if (!set) return literal(char);
		const negated = char !== char.toLowerCase();
		if (inSet) return negated ? bad("%" + char + " in a set") : set;
		return `[${negated ? "^" : ""}${set}]`;
	};

	const set = () => {
		let out = "[";
		if (pattern[i] === "^") out += pattern[i++];
		const start = i;
		while (i === start || pattern[i] !== "]") {
			const char = pattern[i++];
			if (char === undefined) bad("missing ]");
			if (char === "%") out += escaped(true);
			else if (
				pattern[i] === "-" &&
				i + 1 < pattern.length &&
				pattern[i + 1] !== "]"
			) {
				out += literal(char) + "-" + literal(pattern[i + 1]);
				i += 2;
			} else out += literal(char);
		}
		i++;
		return out + "]";
	};

	while (i < pattern.length) {
		const char = pattern[i++];
		if (char === "(" || char === ")") {
			if (char === "(" && ++captures && pattern[i] === ")")
				positions.push(captures);
			source += char;
			continue;
		}
		if (char === "$" && i === pattern.length) {
			source += "$";
			continue;
		}
		source +=
			char === "%"
				? escaped(false)
				: char === "["
					? set()
					: char === "."
						? "[^]"
						: literal(char);
		if (pattern[i] === "-") {
			source += "*?";
			i++;
		} else if (pattern[i] === "*" || pattern[i] === "+" || pattern[i] === "?")
			source += pattern[i++];
	}
	const flags = (anchored ? "y" : "g") + (positions.length ? "d" : "");
	// engines slow a RegExp down once it has a property of its own
	const compiled = {
		re: new RegExp(source, flags),
		positions: positions.length ? positions : null,
	};
	patterns.set(pattern, compiled);
	return compiled;
}

function execute({ re, positions }, s, from) {
	re.lastIndex = from;
	const match = re.exec(s);
	// () captures where it is
	if (match && positions)
		for (const n of positions) match[n] = match.indices[n][0] + 1;
	return match;
}

// 5.1 moves a start past the end back to the end
function startAt(s, init) {
	if (init === undefined) return 0;
	init = number(init);
	const at = init > 0 ? init - 1 : init < 0 ? s.length + init : 0;
	return Math.min(Math.max(at, 0), s.length);
}

function string_find(s, pattern, init, plain) {
	s = string(s);
	pattern = string(pattern);
	const from = startAt(s, init);
	if (plain) {
		const at = s.indexOf(pattern, from);
		return at < 0 ? undefined : [at + 1, at + pattern.length];
	}
	const match = execute(regExp(pattern), s, from);
	if (!match) return undefined;
	const range = [match.index + 1, match.index + match[0].length];
	for (let i = 1; i < match.length; i++) range.push(match[i]);
	return range;
}

function string_find_first(s, pattern, init, plain) {
	s = string(s);
	if (!plain) {
		const match = execute(regExp(string(pattern)), s, startAt(s, init));
		return match ? match.index + 1 : undefined;
	}
	const at = s.indexOf(string(pattern), startAt(s, init));
	return at < 0 ? undefined : at + 1;
}

function captured(match) {
	if (!match) return undefined;
	return match.length < 3 ? match[match.length - 1] : match.slice(1);
}

function string_match(s, pattern, init) {
	s = string(s);
	return captured(execute(regExp(string(pattern)), s, startAt(s, init)));
}

function string_gmatch(s, pattern) {
	s = string(s);
	const compiled = regExp(string(pattern));
	const { re } = compiled;
	if (re.sticky) unsupported("^ in gmatch");
	let at = 0;
	return () => {
		// the loop body may use the same pattern
		const match = execute(compiled, s, at);
		if (match) at = re.lastIndex + (match[0] === "" ? 1 : 0);
		return captured(match);
	};
}

function replacer(replacement) {
	if (typeof replacement === "function")
		return (whole, ...rest) => {
			// the offset and the subject come after the captures
			const value = first(
				rest.length > 2
					? replacement(...rest.slice(0, -2))
					: replacement(whole),
			);
			if (value === undefined || value === false) return whole;
			if (typeof value === "string" || typeof value === "number")
				return text(value);
			return fail(`invalid replacement value (a ${type(value)})`);
		};
	if (replacement instanceof Table) unsupported("gsub with a table");
	replacement = string(replacement);
	return (whole, ...rest) =>
		replacement.replace(/%([^]?)/g, (_, char) => {
			if (char === "") unsupported("% at the end of a replacement");
			if (char === "0" || (char === "1" && rest.length === 2)) return whole;
			if (char < "1" || char > "9") return char;
			if (char > rest.length - 2) fail("invalid capture index");
			return rest[char - 1];
		});
}

function gsubRegExp(pattern) {
	const { re, positions } = regExp(string(pattern));
	if (positions) unsupported("() in gsub");
	re.lastIndex = 0;
	return re;
}

function string_gsub(s, pattern, replacement, max) {
	if (max !== undefined) unsupported("gsub with a limit");
	const re = gsubRegExp(pattern);
	const replace = replacer(replacement);
	let count = 0;
	const out = string(s).replace(re, (...match) => {
		count++;
		return replace(...match);
	});
	return [out, count];
}

function string_gsub_first(s, pattern, replacement, max) {
	if (max !== undefined) unsupported("gsub with a limit");
	const re = gsubRegExp(pattern);
	const plain = typeof replacement === "string" && !/[%$]/.test(replacement);
	return string(s).replace(re, plain ? replacement : replacer(replacement));
}

function string_byte(s, i = 1, j = i) {
	s = string(s);
	i = number(i);
	if (i < 0) i += s.length + 1;
	if (arguments.length < 3)
		return i > 0 && i <= s.length ? s.charCodeAt(i - 1) : undefined;
	j = number(j);
	if (j < 0) j += s.length + 1;
	const bytes = [];
	for (i = Math.max(i, 1); i <= Math.min(j, s.length); i++)
		bytes.push(s.charCodeAt(i - 1));
	return bytes.length > 1 ? bytes : bytes[0];
}

function string_sub(s, i, j = -1) {
	s = string(s);
	i = number(i);
	j = number(j);
	if (i < 0) i += s.length + 1;
	if (j < 0) j += s.length + 1;
	return j < 1 ? "" : s.slice(Math.max(i - 1, 0), j);
}

const NOT_ASCII = /[^\x00-\x7f]/;

function string_lower(s) {
	s = string(s);
	return NOT_ASCII.test(s)
		? s.replace(/[A-Z]+/g, (run) => run.toLowerCase())
		: s.toLowerCase();
}

function string_upper(s) {
	s = string(s);
	return NOT_ASCII.test(s)
		? s.replace(/[a-z]+/g, (run) => run.toUpperCase())
		: s.toUpperCase();
}

function string_format(format, value) {
	const spec = /^%\.(\d{1,2})([fg])$/.exec(string(format));
	if (!spec) unsupported("format " + JSON.stringify(format));
	const print = spec[2] === "f" ? fixed : general;
	return print(number(value), Number(spec[1]));
}

function table_insert(table, value) {
	if (arguments.length !== 2) unsupported("table.insert with a position");
	if (value !== undefined) checkTable(table, "insert").push(value);
}

function table_remove(table, position) {
	if (position !== undefined) unsupported("table.remove with a position");
	const { list } = checkTable(table, "remove");
	if (list.length === 1) return undefined;
	const value = list.pop();
	trimList(list);
	return value;
}

function table_concat(table, separator = "", from = 1, to = length(table)) {
	let out = "";
	for (let i = from; i <= to; i++) {
		const value = table.get(i);
		if (typeof value !== "string" && typeof value !== "number")
			fail(
				`invalid value (${type(value)}) at index ${i} in table for 'concat'`,
			);
		out += i === from ? text(value) : separator + text(value);
	}
	return out;
}

function table_sort(table, before = lt) {
	const { list } = checkTable(table, "sort");
	const sorted = list
		.slice(1)
		.sort((a, b) => (truthy(before(a, b)) ? -1 : truthy(before(b, a)) ? 1 : 0));
	for (let i = 0; i < sorted.length; i++) list[i + 1] = sorted[i];
}

function truthy(result) {
	const value = first(result);
	return value !== undefined && value !== false;
}

const math_huge = Infinity;
const math_pi = Math.PI;
const math_abs = (x) => Math.abs(number(x));
const math_acos = (x) => Math.acos(number(x));
const math_asin = (x) => Math.asin(number(x));
const math_atan = (x) => Math.atan(number(x));
const math_ceil = (x) => Math.ceil(number(x));
const math_cos = (x) => Math.cos(number(x));
const math_exp = (x) => Math.exp(number(x));
const math_floor = (x) => Math.floor(number(x));
const math_fmod = (x, y) => number(x) % number(y);
const math_log = (x) => Math.log(number(x));
const math_max = (...values) => Math.max(...values.map(number));
const math_min = (...values) => Math.min(...values.map(number));
const math_sin = (x) => Math.sin(number(x));
const math_sqrt = (x) => Math.sqrt(number(x));
const math_tan = (x) => Math.tan(number(x));
const math_random = (from, to) =>
	number(from) + Math.floor(Math.random() * (number(to) - from + 1));
// Math.random seeds itself
const math_randomseed = () => {};
const os_clock = () => performance.now() / 1000;

function once(load) {
	let value;
	return () => (value ??= first(load()));
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encode(value) {
	return value.replace(/[^\x00-\x7f]+/g, (run) => {
		let bytes = "";
		for (const byte of encoder.encode(run)) bytes += String.fromCharCode(byte);
		return bytes;
	});
}

function decode(value) {
	return value.replace(/[^\x00-\x7f]+/g, (run) =>
		decoder.decode(Uint8Array.from(run, (char) => char.charCodeAt(0))),
	);
}

// an object stays the same table so tables that are keyed by frame work
const known = new WeakMap();

function toLua(value, owner) {
	if (typeof value === "string") return encode(value);
	if (typeof value === "function")
		return (...args) => toLua(value.apply(owner, args.map(toJs)));
	if (value === null || value === undefined) return undefined;
	if (typeof value !== "object") return value;
	let table = known.get(value);
	if (!table) known.set(value, (table = new Table()));
	table.host = true;
	table.list = NO_LIST;
	table.hash = NO_HASH;
	if (Array.isArray(value))
		value.forEach((item, i) => table.set(i + 1, toLua(item)));
	else
		for (const key of Object.keys(value))
			table.set(encode(key), toLua(value[key], value));
	return table;
}

function toJs(value) {
	if (typeof value === "string") return decode(value);
	if (typeof value === "function")
		return (...args) => toJs(first(value(...args.map((arg) => toLua(arg)))));
	if (!(value instanceof Table)) return value;
	const items = [];
	for (let i = 1; i < value.list.length; i++) items.push(toJs(value.list[i]));
	if (value.hash === NO_HASH) return items;
	const entries = [];
	for (const [key, item] of value.hash) {
		if (item === undefined) continue;
		if (typeof key !== "string" && typeof key !== "number")
			unsupported(`a ${type(key)} as key of an object`);
		entries.push([decode(String(key)), toJs(item)]);
	}
	if (entries.length === 0) return items;
	items.forEach((item, i) => entries.push([i + 1, item]));
	return Object.fromEntries(entries);
}

export default function neowbunto(host) {
	const mw = toLua(host);
	return toJs(
		first(
			(() => {
				let config;
				const require$config = once(() => {
					let byte = string_byte;
					let find = string_find;
					let sub = string_sub;
					let ws = new Table()
						.set(32, true)
						.set(9, true)
						.set(10, true)
						.set(11, true)
						.set(12, true)
						.set(13, true);
					let trim_span;
					trim_span = (s, from, to) => {
						let $1, $2;
						let i = from;
						let j = to;
						while (
							le(i, j) &&
							($1 = index(ws, string_byte(s, i))) !== undefined &&
							$1 !== false
						) {
							i = number(i) + 1;
						}
						while (
							le(i, j) &&
							($2 = index(ws, string_byte(s, j))) !== undefined &&
							$2 !== false
						) {
							j = number(j) - 1;
						}
						return string_sub(s, i, j);
					};
					let trim;
					trim = (s$1) => {
						let $1, $2;
						let str = tostring(s$1 !== undefined && s$1 !== false ? s$1 : "");
						if (
							(($1 = index(ws, string_byte(str, 1))) !== undefined &&
								$1 !== false) ||
							(($2 = index(ws, string_byte(str, -1))) !== undefined &&
								$2 !== false)
						) {
							return trim_span(str, 1, length(str));
						} else {
							return str;
						}
					};
					let split_lines;
					split_lines = (s$2) => {
						let out = new Table();
						let text$1 = tostring(
							s$2 !== undefined && s$2 !== false ? s$2 : "",
						);
						let pos = 1;
						let nl = string_find_first(text$1, "\x0a", 1, true);
						while (nl !== undefined) {
							table_insert(out, string_sub(text$1, pos, number(nl) - 1));
							pos = number(nl) + 1;
							nl = string_find_first(text$1, "\x0a", pos, true);
						}
						table_insert(out, string_sub(text$1, pos));
						return out;
					};
					let split_semi;
					split_semi = (raw) => {
						let out$1 = new Table();
						let s$3 = tostring(raw !== undefined && raw !== false ? raw : "");
						let n = length(s$3);
						if (s$3 !== "") {
							let pos$1 = 1;
							let done = false;
							while (!done) {
								let semi = string_find_first(s$3, ";", pos$1, true);
								let stop;
								if (semi !== undefined) {
									stop = number(semi) - 1;
								} else {
									stop = n;
								}
								table_insert(out$1, trim_span(s$3, pos$1, stop));
								if (semi !== undefined) {
									pos$1 = number(semi) + 1;
								} else {
									done = true;
								}
							}
						}
						return out$1;
					};
					let strip_var_key;
					strip_var_key = (k) => {
						let $1;
						return ($1 = first(string_match(tostring(k), "^%$(.*)%$$"))) !==
							undefined && $1 !== false
							? $1
							: tostring(k);
					};
					let dollar_key;
					dollar_key = (name) => {
						return "$" + text(name) + "$";
					};
					let config_name_3f;
					config_name_3f = (name$1) => {
						let $1, $2;
						return ($2 =
							($1 = first(string_match(self(name$1), "^FNC%-"))) !==
								undefined && $1 !== false
								? $1
								: first(string_match(self(name$1), "^FSE%-"))) !== undefined &&
							$2 !== false
							? $2
							: first(string_match(self(name$1), "^ROFBUG"));
					};
					let formula_name_3f;
					formula_name_3f = (name$2) => {
						let $1;
						return !(
							($1 = config_name_3f(name$2)) !== undefined && $1 !== false
						);
					};
					let parse_vars;
					parse_vars = (text$2) => {
						let $1;
						let vars = new Table();
						let is_fse = false;
						let rof_key = "$FNC-ROFBUG$";
						for (
							let $next = string_gmatch(
									tostring(
										text$2 !== undefined && text$2 !== false ? text$2 : "",
									),
									"<var>(.-)</var>",
								),
								$result,
								block;
							(block = first(($result = $next()))) !== undefined;
						) {
							let block0 = string_gsub_first(self(block), "<!%-%-.-%-%->", "");
							let lines = split_lines(block0);
							let i$1 = 1;
							while (i$1 <= length(lines)) {
								{
									let t = trim(index(lines, i$1));
									if (t !== "") {
										let eq = string_find_first(self(t), "=", 1, true);
										if (eq !== undefined) {
											let k$1 = trim(string_sub(self(t), 1, number(eq) - 1));
											let v = trim(string_sub(self(t), number(eq) + 1));
											{
												let q = string_sub(self(v), 1, 1);
												if (
													(q === "\x22" || q === "'") &&
													(v === q || string_sub(self(v), -1) !== q)
												) {
													let parts = listOf([
														undefined,
														string_sub(self(v), 2),
													]);
													let done$1 = false;
													while (!done$1 && i$1 < length(lines)) {
														i$1 = i$1 + 1;
														table_insert(parts, index(lines, i$1));
														if (
															string_sub(self(trim(index(lines, i$1))), -1) ===
															q
														) {
															let joined = table_concat(parts, "\x0a");
															let close_at = string_find_first(
																joined,
																q + "[^" + q + "]*$",
															);
															if (close_at !== undefined) {
																v = string_sub(joined, 1, number(close_at) - 1);
															}
															done$1 = true;
														}
													}
												} else {
													if (q === "\x22" || q === "'") {
														v = string_sub(self(v), 2, -2);
													}
												}
											}
											if (!(
												($1 = first(string_match(self(k$1), "^%$.*%$$"))) !==
													undefined && $1 !== false
											)) {
												k$1 = dollar_key(k$1);
											}
											setIndex(vars, k$1, v);
											if (
												string_find_first(self(k$1), "^%$F?N?C?%-?ROFBUG") !==
												undefined
											) {
												rof_key = k$1;
											}
											if (
												!is_fse &&
												string_find_first(self(k$1), "FSE-", 1, true) !==
													undefined
											) {
												is_fse = true;
											}
										}
									}
								}
								i$1 = i$1 + 1;
							}
						}
						return [vars, is_fse, rof_key];
					};
					let get_var_key;
					get_var_key = (vars$1, prefix, lead, name$3) => {
						let $1;
						if (prefix === "") {
							return dollar_key(text(lead) + text(name$3));
						} else {
							let tab = first(string_match(self(prefix), "[^|]*$"));
							let key = dollar_key(text(lead) + text(tab) + "-" + text(name$3));
							if (($1 = index(vars$1, key)) !== undefined && $1 !== false) {
								return key;
							} else {
								return get_var_key(
									vars$1,
									string_sub(self(prefix), 1, -2 - length(tab)),
									lead,
									name$3,
								);
							}
						}
					};
					let strip_refs;
					strip_refs = (raw$1) => {
						let body = tostring(
							raw$1 !== undefined && raw$1 !== false ? raw$1 : "",
						);
						if (string_find_first(body, "<", 1, true) !== undefined) {
							body = string_gsub_first(body, "<ref[^>]*>.-</ref>", "");
							body = string_gsub_first(body, "<ref[^>]*/>", "");
						}
						return trim(body);
					};
					let is_numeric_array_body;
					is_numeric_array_body = (raw$2) => {
						let body$1 = strip_refs(raw$2);
						let lower = string_lower(self(body$1));
						if (body$1 === "") {
							return false;
						} else {
							if (
								string_find_first(self(body$1), "{{", 1, true) !== undefined ||
								string_find_first(lower, "#expr", 1, true) !== undefined
							) {
								return false;
							} else {
								if (
									!(string_find_first(self(body$1), ";", 1, true) !== undefined)
								) {
									return (
										tonumber(string_gsub_first(self(body$1), ",", "")) !==
										undefined
									);
								} else {
									let ok = true;
									for (
										let _ = 1, $list = ipairs(split_semi(body$1)), part;
										(part = $list[_]) !== undefined;
										_++
									) {
										if (!ok) {
											break;
										}
										if (
											part !== "" &&
											tonumber(string_gsub_first(self(part), ",", "")) ===
												undefined
										) {
											ok = false;
										}
									}
									return ok;
								}
							}
						}
					};
					let parse_number_list;
					parse_number_list = (raw$3) => {
						let tbl_26_ = new Table();
						let i_27_ = 0;
						for (
							let _$1 = 1, $list = ipairs(split_semi(raw$3)), part$1;
							(part$1 = $list[_$1]) !== undefined;
							_$1++
						) {
							let val_28_;
							if (part$1 === "") {
								val_28_ = 0;
							} else {
								let n$1 =
									tonumber(part$1) ??
									tonumber(string_gsub_first(self(part$1), ",", ""));
								if (!(n$1 !== undefined && n$1 !== false)) {
									error("config: not a number in list: `" + text(part$1) + "`");
								}
								val_28_ = n$1;
							}
							if (undefined !== val_28_) {
								i_27_ = i_27_ + 1;
								setIndex(tbl_26_, i_27_, val_28_);
							}
						}
						return tbl_26_;
					};
					let parse_string_list;
					parse_string_list = (raw$4) => {
						let tbl_26_$1 = new Table();
						let i_27_$1 = 0;
						for (
							let _$2 = 1, $list = ipairs(split_semi(raw$4)), part$2;
							(part$2 = $list[_$2]) !== undefined;
							_$2++
						) {
							let val_28_$1;
							if (part$2 !== "") {
								val_28_$1 = part$2;
							} else {
								val_28_$1 = undefined;
							}
							if (undefined !== val_28_$1) {
								i_27_$1 = i_27_$1 + 1;
								setIndex(tbl_26_$1, i_27_$1, val_28_$1);
							}
						}
						return tbl_26_$1;
					};
					let parse_schema;
					parse_schema = (raw$5) => {
						if (raw$5 !== undefined && raw$5 !== false && trim(raw$5) !== "") {
							return split_semi(raw$5);
						} else {
							return undefined;
						}
					};
					let build_branch_map;
					build_branch_map = (vars$2, prefix$1) => {
						let $1, $2, $3, $4, $5;
						let schema_str = index(
							vars$2,
							get_var_key(vars$2, prefix$1, "FNC-", "SCHEMA"),
						);
						if (!(schema_str !== undefined && schema_str !== false)) {
							return new Table();
						} else {
							let schema =
								($1 = parse_schema(schema_str)) !== undefined && $1 !== false
									? $1
									: new Table();
							let trunk =
								($2 = index(schema, 1)) !== undefined && $2 !== false
									? $2
									: "N";
							let seen = new Table();
							let branch_letters = new Table();
							for (
								let _$3 = 1, $list = ipairs(schema), letter;
								(letter = $list[_$3]) !== undefined;
								_$3++
							) {
								if (
									letter !== trunk &&
									!(($3 = index(seen, letter)) !== undefined && $3 !== false)
								) {
									setIndex(seen, letter, true);
									table_insert(branch_letters, letter);
								}
							}
							let branch_key = get_var_key(vars$2, prefix$1, "FNC-", "BRANCH");
							let branch_map = new Table();
							let bi = 1;
							for (
								let _$4 = 1,
									$list = ipairs(
										parse_string_list(
											($4 = index(vars$2, branch_key)) !== undefined &&
												$4 !== false
												? $4
												: "",
										),
									),
									name$4;
								(name$4 = $list[_$4]) !== undefined;
								_$4++
							) {
								if (
									($5 = index(branch_letters, bi)) !== undefined &&
									$5 !== false
								) {
									setIndex(branch_map, name$4, index(branch_letters, bi));
									setIndex(
										branch_map,
										string_gsub_first(self(name$4), "%s+", ""),
										index(branch_letters, bi),
									);
									bi = bi + 1;
								}
							}
							return branch_map;
						}
					};
					let index_overrides;
					index_overrides = (vars$3, prefix$2) => {
						let $1, $2, $3, $4, $5;
						let key$1 = get_var_key(vars$3, prefix$2, "FNC-", "INDEX");
						let tbl_21_ = new Table();
						for (
							let _$5 = 1,
								$list = ipairs(parse_string_list(index(vars$3, key$1))),
								part$3;
							(part$3 = $list[_$5]) !== undefined;
							_$5++
						) {
							let k_22_, v_23_;
							{
								$1 = string_match(self(part$3), "^(.-)%.(.+)$");
								let name$5 = nth($1, 0),
									col = nth($1, 1);
								if (name$5 !== undefined && name$5 !== false) {
									$2 = string_gsub_first(self(name$5), "%s+", "");
									$3 = trim(col);
									k_22_ = $2;
									v_23_ = $3;
								} else {
									$4 = undefined;
									$5 = undefined;
									k_22_ = $4;
									v_23_ = $5;
								}
							}
							if (k_22_ !== undefined && v_23_ !== undefined) {
								setIndex(tbl_21_, k_22_, v_23_);
							}
						}
						return tbl_21_;
					};
					let parse_rofbug;
					parse_rofbug = (vars$4, key$2) => {
						let cols = new Table();
						for (
							let _$6 = 1,
								$list = ipairs(parse_string_list(index(vars$4, key$2))),
								c;
							(c = $list[_$6]) !== undefined;
							_$6++
						) {
							setIndex(cols, c, true);
						}
						return [
							cols,
							index(
								new Table()
									.set("2019", 0.050000000000000003)
									.set("2020", 0.029999999999999999),
								first(string_match(self(key$2), "(%d*)%$$")),
							),
						];
					};
					let formula_env;
					formula_env = (vars$5) => {
						let $1, $2, $3, $4, $5;
						let tbl_21_$1 = new Table();
						for (const [k$2, v$1] of pairs(vars$5)) {
							if (v$1 === undefined) continue;
							let k_22_$1, v_23_$1;
							{
								let name$6 = strip_var_key(k$2);
								if (
									($1 = formula_name_3f(name$6)) !== undefined &&
									$1 !== false
								) {
									$2 = name$6;
									$3 = v$1;
									k_22_$1 = $2;
									v_23_$1 = $3;
								} else {
									$4 = undefined;
									$5 = undefined;
									k_22_$1 = $4;
									v_23_$1 = $5;
								}
							}
							if (k_22_$1 !== undefined && v_23_$1 !== undefined) {
								setIndex(tbl_21_$1, k_22_$1, v_23_$1);
							}
						}
						return tbl_21_$1;
					};
					let build_config;
					build_config = (vars$6, prefix$3) => {
						let prefix0 =
							prefix$3 !== undefined && prefix$3 !== false ? prefix$3 : "";
						let schema_key = get_var_key(vars$6, prefix0, "FNC-", "SCHEMA");
						let schema$1 = parse_schema(index(vars$6, schema_key));
						return new Table()
							.set("vars", vars$6)
							.set("prefix", prefix0)
							.set("schema", schema$1)
							.set("branch-map", build_branch_map(vars$6, prefix0))
							.set("formula-env", formula_env(vars$6));
					};
					let parse_page_config;
					parse_page_config = (text$3, prefix$4) => {
						let $1, $2, $3, $4;
						$1 = parse_vars(text$3);
						let vars$7 = nth($1, 0),
							is_fse$1 = nth($1, 1),
							rof_key$1 = nth($1, 2);
						let cfg = build_config(vars$7, prefix$4);
						$2 = parse_rofbug(vars$7, rof_key$1);
						$3 = nth($2, 0);
						$4 = nth($2, 1);
						setIndex(cfg, "rof-cols", $3);
						setIndex(cfg, "rof-offset", $4);
						return [cfg, is_fse$1];
					};
					return new Table()
						.set("split-semi", split_semi)
						.set("config-name?", config_name_3f)
						.set("parse-vars", parse_vars)
						.set("get-var-key", get_var_key)
						.set("index-overrides", index_overrides)
						.set("is-numeric-array-body", is_numeric_array_body)
						.set("parse-number-list", parse_number_list)
						.set("parse-schema", parse_schema)
						.set("build-branch-map", build_branch_map)
						.set("formula-env", formula_env)
						.set("build-config", build_config)
						.set("parse-page-config", parse_page_config);
				});
				config = require$config();
				let render;
				const require$render = once(() => {
					let config$1 = require$config();
					let parser = require$parser();
					let eval$1 = require$eval();
					let wikitable = require$wikitable();
					let tablecache = require$tablecache();
					let byte$1 = string_byte;
					let find$1 = string_find;
					let sub$1 = string_sub;
					let ws_byte = new Table()
						.set(32, true)
						.set(9, true)
						.set(10, true)
						.set(11, true)
						.set(12, true)
						.set(13, true);
					let trim$1;
					trim$1 = (s$4) => {
						let $1, $2;
						let str$1 = tostring(s$4 !== undefined && s$4 !== false ? s$4 : "");
						if (
							(($1 = index(ws_byte, string_byte(str$1, 1))) !== undefined &&
								$1 !== false) ||
							(($2 = index(ws_byte, string_byte(str$1, -1))) !== undefined &&
								$2 !== false)
						) {
							let a = string_find_first(str$1, "%S") ?? length(str$1) + 1;
							let b = length(str$1);
							while (
								b >= a &&
								string_find_first(str$1, "^%s", b) !== undefined
							) {
								b = b - 1;
							}
							return string_sub(str$1, a, b);
						} else {
							return str$1;
						}
					};
					let each_line;
					each_line = (text$4) => {
						let pos$2 = 1;
						let _236_;
						_236_ = () => {
							if (pos$2 !== undefined && pos$2 !== false) {
								let nl$1 = string_find_first(self(text$4), "\x0a", pos$2, true);
								let line = string_sub(
									self(text$4),
									pos$2,
									(nl$1 ?? length(text$4) + 1) - 1,
								);
								pos$2 =
									nl$1 !== undefined && nl$1 !== false
										? number(nl$1) + 1
										: nl$1;
								return line;
							} else {
								return undefined;
							}
						};
						return _236_;
					};
					let failed = new Table();
					let warn_21;
					warn_21 = (name$7, reason, ctx, _3ftext) => {
						let $1, $2;
						if (!(($1 = index(failed, name$7)) !== undefined && $1 !== false)) {
							setIndex(failed, name$7, true);
							let place;
							if (($2 = field(ctx, "where")) !== undefined && $2 !== false) {
								place =
									" at level " +
									text(field(ctx, "level")) +
									text(field(ctx, "where"));
							} else {
								place = "";
							}
							return field(mw, "addWarning")(
								"'''Neowbunto''': " +
									text(
										first(
											field(
												field(mw, "text"),
												"nowiki",
											)(
												"$" +
													text(name$7) +
													"$" +
													text(place) +
													": " +
													text(reason),
											),
										),
									),
								name$7,
								_3ftext,
							);
						} else {
							return undefined;
						}
					};
					let content_lang = first(
						field(field(mw, "language"), "getContentLanguage")(),
					);
					let format_memo = new Table();
					let strip_zeros;
					strip_zeros = (raw$6) => {
						if (string_byte(raw$6, -1) === 48) {
							return string_gsub_first(self(raw$6), "%.?0+$", "");
						} else {
							return raw$6;
						}
					};
					let fmt;
					fmt = (n$2, _3fpattern) => {
						let $1;
						let raw$7 = string_format(
							self(
								_3fpattern !== undefined && _3fpattern !== false
									? _3fpattern
									: "%.2f",
							),
							n$2,
						);
						if (!(
							($1 = index(format_memo, raw$7)) !== undefined && $1 !== false
						)) {
							setIndex(
								format_memo,
								raw$7,
								first(
									method(
										content_lang,
										"formatNum",
										tonumber(strip_zeros(raw$7)),
									),
								),
							);
						}
						return index(format_memo, raw$7);
					};
					let next_tab_21;
					next_tab_21 = (text$5, tabs) => {
						let $1, $2, $3, $4, $5;
						for (
							let $next = string_gmatch(self(text$5), "()[|<{]"), $result, at;
							(at = first(($result = $next()))) !== undefined;
						) {
							let inner =
								($2 =
									($1 = first(
										string_match(self(text$5), "^|%-|([^=]*)=", at),
									)) !== undefined && $1 !== false
										? $1
										: first(
												string_match(
													self(text$5),
													"^<tabber[^>]*>([^|=]*)=",
													at,
												),
											)) !== undefined && $2 !== false
									? $2
									: first(string_match(self(text$5), "^</tabber(%s*)>", at));
							let outer =
								($3 = first(
									string_match(self(text$5), "^{{%s*[Tt]abber(%s*)|", at),
								)) !== undefined && $3 !== false
									? $3
									: ($4 = field(tabs, "outer")) !== undefined && $4 !== false
										? first(
												string_match(
													self(text$5),
													"^|([^|=<{\x0a]+)\x0a%s*|",
													at,
												),
											)
										: $4;
							if (
								(inner !== undefined && inner !== false) ||
								(outer !== undefined && outer !== false)
							) {
								setIndex(
									tabs,
									"inner",
									inner !== undefined && inner !== false ? inner : "",
								);
							}
							if (outer !== undefined && outer !== false) {
								setIndex(tabs, "outer", outer);
							}
						}
						let outer$1 = string_gsub_first(
							self(
								($5 = field(tabs, "outer")) !== undefined && $5 !== false
									? $5
									: "",
							),
							"[^%a%d]+",
							"",
						);
						let inner$1 = string_gsub_first(
							self(field(tabs, "inner")),
							"[^%a%d]+",
							"",
						);
						return string_match(outer$1 + "|" + inner$1, "^|?(.-)|?$");
					};
					let next_cell_toggle_21;
					next_cell_toggle_21 = (builder) => {
						let cell_id =
							text(field(builder, "id")) +
							"-c" +
							text(field(builder, "cell-count"));
						setIndex(
							builder,
							"cell-count",
							number(field(builder, "cell-count")) + 1,
						);
						table_insert(
							field(builder, "classes"),
							"mw-customtoggle-" + cell_id + "-off",
						);
						table_insert(
							field(builder, "classes"),
							"mw-customtoggle-" + cell_id + "-on",
						);
						return cell_id;
					};
					let rof_cell_html;
					rof_cell_html = (cell_id$1, v_norm, v_rof) => {
						return (
							"<span class=\x22mw-collapsible mw-collapsed\x22 id=\x22mw-customcollapsible-" +
							text(cell_id$1) +
							"-off\x22>" +
							text(v_norm) +
							"</span>" +
							"<span class=\x22mw-collapsible\x22 id=\x22mw-customcollapsible-" +
							text(cell_id$1) +
							"-on\x22>" +
							text(v_rof) +
							"</span>"
						);
					};
					let toggle_cell;
					toggle_cell = (builder$1, value, v_rof$1, attrs) => {
						return (
							text(attrs !== undefined && attrs !== false ? attrs : "") +
							text(
								rof_cell_html(next_cell_toggle_21(builder$1), value, v_rof$1),
							)
						);
					};
					let history_page_3f;
					history_page_3f = () => {
						let title = first(field(field(mw, "title"), "getCurrentTitle")());
						return string_find(self(field(title, "text")), "/History", 1, true);
					};
					let make_editor_btn_html;
					make_editor_btn_html = (is_fse$2) => {
						let $1;
						if (
							is_fse$2 !== undefined &&
							is_fse$2 !== false &&
							!(($1 = first(history_page_3f())) !== undefined && $1 !== false)
						) {
							let title$1 = first(
								field(field(mw, "title"), "getCurrentTitle")(),
							);
							return (
								"<div class=\x22wds-button open-se\x22>" +
								"[https://se.tds.wiki/tower/" +
								text(
									first(
										field(field(mw, "uri"), "encode")(
											field(title$1, "text"),
											"PATH",
										),
									),
								) +
								" Open in Statistics Editor]" +
								"</div>"
							);
						} else {
							return undefined;
						}
					};
					let wrap_rofbug;
					wrap_rofbug = (table_out, builder$2, is_fse$3) => {
						let $1;
						let label_id = text(field(builder$2, "id")) + "-label";
						let classes = new Table();
						for (
							let _$7 = 1, $list = ipairs(field(builder$2, "classes")), c$1;
							(c$1 = $list[_$7]) !== undefined;
							_$7++
						) {
							table_insert(classes, c$1);
						}
						table_insert(classes, "mw-customtoggle-" + label_id + "-off");
						table_insert(classes, "mw-customtoggle-" + label_id + "-on");
						let btn_classes = table_concat(classes, " ");
						let btn =
							"<div class=\x22wds-button " +
							btn_classes +
							"\x22>" +
							"<span class=\x22mw-collapsible\x22 id=\x22mw-customcollapsible-" +
							label_id +
							"-on\x22>Disable Rate of Fire Bug</span>" +
							"<span class=\x22mw-collapsible mw-collapsed\x22 id=\x22mw-customcollapsible-" +
							label_id +
							"-off\x22>Enable Rate of Fire Bug</span>" +
							"</div>";
						let editor =
							($1 = make_editor_btn_html(is_fse$3)) !== undefined &&
							$1 !== false
								? $1
								: "";
						let body$2 = "<div>\x0a" + text(table_out) + "\x0a</div>";
						return (
							"<div class=\x22rofbug-wrapper\x22>" +
							btn +
							text(editor) +
							body$2 +
							"</div>"
						);
					};
					let formula_name_evaluable_3f;
					formula_name_evaluable_3f = (name$8, formula_env$1) => {
						let $1, $2, $3, $4;
						$1 = field(parser, "parse-pin-parts")(name$8);
						let base = nth($1, 0),
							pin_lvl = nth($1, 1);
						return ($4 =
							($3 =
								($2 = index(formula_env$1, base)) !== undefined && $2 !== false
									? $2
									: base === "FNC-TOTALPRICE") !== undefined && $3 !== false
								? $3
								: string_find_first(self(base), "^FNC%-TOTAL%-.")) !==
							undefined && $4 !== false
							? $4
							: pin_lvl !== undefined && pin_lvl !== false
								? string_find_first(self(base), ".", 1, true)
								: pin_lvl;
					};
					let eval_known_var;
					eval_known_var = (name$9, ctx$1) => {
						return field(eval$1, "eval-node")(
							ctx$1,
							field(parser, "parse-var")(
								name$9,
								field(ctx$1, "formula-env"),
								field(ctx$1, "parse-cache"),
								new Table(),
							),
						);
					};
					let eval_var_name;
					eval_var_name = (name$10, ctx$2) => {
						let $1,
							$2,
							$3,
							$4,
							$5,
							$6,
							$7,
							$8,
							$9,
							$10,
							$11,
							$12,
							$13,
							$14,
							$15,
							$16,
							$17,
							$18,
							$19;
						let ast = index(field(ctx$2, "parse-cache"), name$10);
						let ok$1, res;
						if (ast !== undefined && ast !== false) {
							$1 = pcall(field(eval$1, "eval-node"), ctx$2, ast);
							$2 = nth($1, 0);
							$3 = nth($1, 1);
							ok$1 = $2;
							res = $3;
						} else {
							if (
								($4 = formula_name_evaluable_3f(
									name$10,
									field(ctx$2, "formula-env"),
								)) !== undefined &&
								$4 !== false
							) {
								$5 = pcall(eval_known_var, name$10, ctx$2);
								$6 = nth($5, 0);
								$7 = nth($5, 1);
								ok$1 = $6;
								res = $7;
							} else {
								if (
									string_find_first(self(name$10), "^%a[%w@-]*$") !==
										undefined &&
									!(
										($8 = field(config$1, "config-name?")(name$10)) !==
											undefined && $8 !== false
									)
								) {
									$9 = false;
									$10 = "not defined in <var>";
									ok$1 = $9;
									res = $10;
								} else {
									$11 = true;
									$12 = undefined;
									ok$1 = $11;
									res = $12;
								}
							}
						}
						if (ok$1 !== undefined && ok$1 !== false) {
							return res;
						} else {
							let msg = string_gsub_first(self(res), "^[^\x0a']-:%d+: ", "");
							let reason$1 = string_gsub_first(msg, "^%l+: ", "");
							let body$3 = index(field(ctx$2, "formula-env"), name$10);
							let paste_3f =
								($15 =
									($14 =
										body$3 !== undefined && body$3 !== false
											? !(
													($13 = field(
														field(ctx$2, "vars"),
														"$FNC-STRICT$",
													)) !== undefined && $13 !== false
												)
											: body$3) !== undefined && $14 !== false
										? !(
												string_find_first(self(body$3), ";", 1, true) !==
												undefined
											)
										: $14) !== undefined && $15 !== false
									? !(
											($16 = field(parser, "mw-expr-body?")(body$3)) !==
												undefined && $16 !== false
										)
									: $15;
							let text_3f =
								($19 =
									($17 =
										paste_3f !== undefined && paste_3f !== false
											? index(field(ctx$2, "parse-cache"), name$10) ===
												undefined
											: paste_3f) !== undefined && $17 !== false
										? ($18 =
												string_find_first(msg, "^lexer: ") ??
												string_find_first(msg, "^parser: unexpected token")) !==
												undefined && $18 !== false
											? $18
											: string_find_first(msg, "^parser: empty formula")
										: $17) !== undefined && $19 !== false
									? true
									: $19;
							if (!(
								paste_3f !== undefined &&
								paste_3f !== false &&
								first(next(field(ctx$2, "row"))) === undefined
							)) {
								warn_21(name$10, reason$1, ctx$2, text_3f);
							}
							if (paste_3f !== undefined && paste_3f !== false) {
								return body$3;
							} else {
								return undefined;
							}
						}
					};
					let gsub_dollars;
					gsub_dollars = (s$5, env, f) => {
						let $1;
						let out$2;
						let from$1 = 1;
						let a$1 = string_find_first(s$5, "$", 1, true);
						while (a$1 !== undefined) {
							let b$1 = string_find_first(s$5, "$", number(a$1) + 1, true);
							let name$11 =
								b$1 !== undefined && b$1 !== false
									? string_sub(s$5, number(a$1) + 1, number(b$1) - 1)
									: b$1;
							if (
								b$1 !== undefined &&
								((($1 = index(env, name$11)) !== undefined && $1 !== false) ||
									string_find_first(name$11, "^%a") !== undefined)
							) {
								let r = first(f(name$11));
								if (r !== undefined && r !== false) {
									out$2 =
										text(out$2 !== undefined && out$2 !== false ? out$2 : "") +
										string_sub(s$5, from$1, number(a$1) - 1) +
										text(r);
									from$1 = number(b$1) + 1;
								}
								a$1 = string_find_first(s$5, "$", number(b$1) + 1, true);
							} else {
								a$1 = b$1;
							}
						}
						if (out$2 !== undefined && out$2 !== false) {
							return text(out$2) + string_sub(s$5, from$1);
						} else {
							return s$5;
						}
					};
					let xd_ctx;
					let xd_active = new Table();
					let expand_token;
					expand_token = (name$12) => {
						let $1;
						if (
							($1 = index(xd_active, name$12)) !== undefined &&
							$1 !== false
						) {
							return warn_21(name$12, "refers back to itself", xd_ctx);
						} else {
							let r$1 = eval_var_name(name$12, xd_ctx);
							if (type(r$1) !== "string") {
								return r$1 !== undefined && r$1 !== false
									? fmt(r$1, field(xd_ctx, "pattern"))
									: r$1;
							} else {
								if (string_find_first(r$1, "$", 1, true) !== undefined) {
									setIndex(xd_active, name$12, true);
									let out$3 = gsub_dollars(
										r$1,
										field(xd_ctx, "formula-env"),
										expand_token,
									);
									setIndex(xd_active, name$12, undefined);
									return out$3;
								} else {
									return r$1;
								}
							}
						}
					};
					let expand_dollars;
					expand_dollars = (text$6, ctx$3) => {
						xd_ctx = ctx$3;
						return gsub_dollars(
							text$6,
							field(ctx$3, "formula-env"),
							expand_token,
						);
					};
					let hide_name;
					hide_name = (name$13) => {
						let $1;
						if (($1 = index(failed, name$13)) !== undefined && $1 !== false) {
							return "\x01" + text(name$13) + "\x01";
						} else {
							return undefined;
						}
					};
					let hide_failed;
					hide_failed = (text$7, formula_env$2) => {
						let $1;
						if (($1 = first(next(failed))) !== undefined && $1 !== false) {
							return gsub_dollars(text$7, formula_env$2, hide_name);
						} else {
							return text$7;
						}
					};
					let join_row;
					join_row = (cells, n$3, formula_env$3) => {
						let row = hide_failed(
							table_concat(cells, "||", 1, n$3),
							formula_env$3,
						);
						let _256_;
						if (string_find_first(self(row), "^[-+}]") !== undefined) {
							_256_ = "| ";
						} else {
							_256_ = "|";
						}
						return text(_256_) + text(row);
					};
					let new_toggle_builder;
					new_toggle_builder = (_3fseed) => {
						let $1;
						if (_3fseed !== undefined && _3fseed !== false) {
							math_randomseed(_3fseed);
						}
						if (
							!(_3fseed !== undefined && _3fseed !== false) &&
							true &&
							($1 = os_clock) !== undefined &&
							$1 !== false
						) {
							math_randomseed(math_floor(number(os_clock()) * 777777777));
						}
						return new Table()
							.set("id", "rofbug-" + tostring(math_random(100000, 999999)))
							.set("classes", new Table())
							.set("cell-count", 0)
							.set("cell", toggle_cell)
							.set("row", join_row);
					};
					let coerce_row_value;
					coerce_row_value = (v$2) => {
						let $1;
						return ($1 = field(wikitable, "scrape-number")(v$2)) !==
							undefined && $1 !== false
							? $1
							: v$2;
					};
					let tab_ctx;
					tab_ctx = (cfg$1, prefix$5, parse_cache, frame, page_cache) => {
						let vars$8 = field(cfg$1, "vars");
						return new Table()
							.set("row", new Table())
							.set("level", 0)
							.set("branch", "")
							.set("ident-stack", new Table())
							.set("series", new Table())
							.set("vars", vars$8)
							.set("prefix", prefix$5)
							.set("formula-env", field(cfg$1, "formula-env"))
							.set("parse-cache", parse_cache)
							.set("frame", frame)
							.set(
								"table-cache",
								field(tablecache, "scope-page-cache")(page_cache, prefix$5),
							)
							.set(
								"branch-map",
								field(config$1, "build-branch-map")(vars$8, prefix$5),
							)
							.set(
								"schema",
								field(
									config$1,
									"parse-schema",
								)(
									index(
										vars$8,
										field(config$1, "get-var-key")(
											vars$8,
											prefix$5,
											"FNC-",
											"SCHEMA",
										),
									),
								),
							);
					};
					let set_row_field_21;
					set_row_field_21 = (row$1, header, stripped, value$1) => {
						setIndex(row$1, header, value$1);
						if (stripped !== header) {
							setIndex(row$1, stripped, value$1);
						}
						return value$1;
					};
					let clear_row_21;
					clear_row_21 = (row$2) => {
						for (const [k$3, _$8] of pairs(row$2)) {
							if (_$8 === undefined) continue;
							setIndex(row$2, k$3, undefined);
						}
						return row$2;
					};
					let enter_table_21;
					enter_table_21 = (ctx$4, parsed, row$3) => {
						let $1;
						setIndex(ctx$4, "level", 0);
						setIndex(ctx$4, "row", row$3);
						setIndex(
							ctx$4,
							"branch",
							field(wikitable, "detect-branch")(
								field(parsed, "title"),
								field(ctx$4, "branch-map"),
							),
						);
						if (($1 = field(parsed, "title")) !== undefined && $1 !== false) {
							setIndex(
								ctx$4,
								"where",
								" in \x22" + text(field(parsed, "title")) + "\x22",
							);
						} else {
							setIndex(ctx$4, "where", " in an untitled table");
						}
						return undefined;
					};
					let name_headers_21;
					name_headers_21 = (parsed$1, ctx$5, cfg$2) => {
						let renamed = false;
						for (
							let i$2 = 1,
								$list = ipairs(field(parsed$1, "header-cells")),
								cell;
							(cell = $list[i$2]) !== undefined;
							i$2++
						) {
							if (string_find_first(cell, "$", 1, true) !== undefined) {
								let h = field(
									wikitable,
									"clean-header-text",
								)(expand_dollars(cell, ctx$5));
								if (h !== index(field(parsed$1, "headers"), i$2)) {
									setIndex(field(parsed$1, "headers"), i$2, h);
									renamed = true;
								}
							}
						}
						if (renamed) {
							return field(tablecache, "build-table-cache")(
								parsed$1,
								field(parsed$1, "index-col"),
								cfg$2,
							);
						} else {
							return undefined;
						}
					};
					let process_table;
					process_table = (
						tbl,
						parsed$2,
						ctx_n,
						ctx_r,
						cfg$3,
						builder$3,
						rc_names,
					) => {
						let $1, $2, $3, $4, $5, $6, $7, $8, $9, $10;
						let headers = field(parsed$2, "headers");
						let header_keys = field(parsed$2, "header-keys");
						let line_cells = field(parsed$2, "line-cells");
						let out$4 = new Table();
						let recursion = new Table();
						let formula_env$4 = field(ctx_n, "formula-env");
						let rof_cols = field(cfg$3, "rof-cols");
						let outc = new Table();
						let row_rof =
							ctx_r !== undefined && ctx_r !== false ? new Table() : ctx_r;
						let has_rc = first(next(rc_names));
						let row_norm = new Table();
						enter_table_21(ctx_n, parsed$2, row_norm);
						setIndex(ctx_n, "pattern", field(builder$3, "pattern"));
						if (ctx_r !== undefined && ctx_r !== false) {
							enter_table_21(ctx_r, parsed$2, row_rof);
							setIndex(ctx_r, "pattern", field(builder$3, "pattern"));
						}
						let level = -1;
						let col_idx = 1;
						let li = 0;
						let rc_3f = false;
						let take_rc;
						take_rc = (name$14) => {
							let $1;
							if (
								($1 = index(rc_names, name$14)) !== undefined &&
								$1 !== false
							) {
								rc_3f = true;
								return "";
							} else {
								return undefined;
							}
						};
						for (
							let $next = each_line(tbl), $result, line$1;
							(line$1 = first(($result = $next()))) !== undefined;
						) {
							let t$1;
							if (
								($1 = index(ws_byte, string_byte(line$1, 1))) !== undefined &&
								$1 !== false
							) {
								t$1 = trim$1(line$1);
							} else {
								t$1 = line$1;
							}
							$2 = string_byte(t$1, 1, 2);
							let b$2 = nth($2, 0),
								b2 = nth($2, 1);
							if (b$2 === 124 && b2 === 45) {
								col_idx = 1;
								clear_row_21(row_norm);
								if (ctx_r !== undefined && ctx_r !== false) {
									clear_row_21(row_rof);
								}
								if (ge(level, 0)) {
									setIndex(row_norm, "Level", level);
									if (ctx_r !== undefined && ctx_r !== false) {
										setIndex(row_rof, "Level", level);
									}
								}
								table_insert(out$4, line$1);
							} else {
								if (b$2 === 124 && b2 !== 125 && b2 !== 43) {
									li = li + 1;
									let cells$1 = index(line_cells, li);
									for (
										let ci = 1, $list = ipairs(cells$1), cell0;
										(cell0 = $list[ci]) !== undefined;
										ci++
									) {
										let cell$1 = cell0;
										if (has_rc !== undefined && has_rc !== false) {
											rc_3f = false;
											let content = gsub_dollars(
												cell$1,
												formula_env$4,
												take_rc,
											);
											if (!rc_3f) {
												setIndex(recursion, col_idx, undefined);
											} else {
												if (
													string_find_first(self(content), "%S") !== undefined
												) {
													setIndex(recursion, col_idx, trim$1(content));
												}
												cell$1 =
													($3 = index(recursion, col_idx)) !== undefined &&
													$3 !== false
														? $3
														: "";
											}
										}
										let h$1 = index(headers, col_idx);
										let h_key = index(header_keys, col_idx);
										if (h$1 === "Level") {
											{
												let _let_274_ = field(
													wikitable,
													"parse-level-keys",
												)(...results(field(wikitable, "split-attrs")(cell$1)));
												let key$3 = index(_let_274_, 1);
												level =
													($4 =
														tonumber(key$3) ??
														(key$3 !== undefined && key$3 !== false
															? tonumber(
																	...results(string_match(self(key$3), "^%d+")),
																)
															: key$3)) !== undefined && $4 !== false
														? $4
														: number(level) + 1;
											}
											setIndex(row_norm, "Level", level);
											setIndex(ctx_n, "level", level);
											if (ctx_r !== undefined && ctx_r !== false) {
												setIndex(row_rof, "Level", level);
												setIndex(ctx_r, "level", level);
											}
										}
										let v_norm$1 = cell$1;
										let v_rof$2 = cell$1;
										let num = tonumber(cell$1);
										if (!(num !== undefined)) {
											if (
												string_find_first(cell$1, "$", 1, true) !== undefined
											) {
												v_norm$1 = expand_dollars(cell$1, ctx_n);
												if (ctx_r !== undefined && ctx_r !== false) {
													v_rof$2 = expand_dollars(cell$1, ctx_r);
												}
											}
											if (
												string_find_first(v_norm$1, "{{#expr:", 1, true) !==
												undefined
											) {
												v_norm$1 = field(eval$1, "expand-inline-expr")(
													v_norm$1,
													ctx_n,
												);
											}
											if (
												ctx_r !== undefined &&
												ctx_r !== false &&
												string_find_first(v_rof$2, "{{#expr:", 1, true) !==
													undefined
											) {
												v_rof$2 = field(eval$1, "expand-inline-expr")(
													v_rof$2,
													ctx_r,
												);
											}
											num = tonumber(v_norm$1);
										}
										let value$2, attrs$1;
										if (num !== undefined) {
											$5 = v_norm$1;
											$6 = undefined;
											value$2 = $5;
											attrs$1 = $6;
										} else {
											$7 = field(wikitable, "split-attrs")(v_norm$1);
											$8 = nth($7, 0);
											$9 = nth($7, 1);
											value$2 = $8;
											attrs$1 = $9;
										}
										let norm = num ?? coerce_row_value(value$2);
										let rof = norm;
										if (ctx_r !== undefined && ctx_r !== false) {
											if (v_rof$2 === v_norm$1) {
												v_rof$2 = value$2;
											} else {
												v_rof$2 = first(
													field(wikitable, "split-attrs")(v_rof$2),
												);
												rof = coerce_row_value(v_rof$2);
											}
										}
										if (h$1 !== undefined && h$1 !== false) {
											set_row_field_21(row_norm, h$1, h_key, norm);
											if (ctx_r !== undefined && ctx_r !== false) {
												set_row_field_21(row_rof, h$1, h_key, rof);
											}
										}
										if (
											ctx_r !== undefined &&
											ctx_r !== false &&
											h$1 !== undefined &&
											h$1 !== false &&
											($10 = index(rof_cols, h$1)) !== undefined &&
											$10 !== false &&
											type(norm) === "number"
										) {
											let rv = field(tablecache, "rof-bug")(
												norm,
												field(cfg$3, "rof-offset"),
											);
											set_row_field_21(row_rof, h$1, h_key, rv);
											v_rof$2 = fmt(rv, "%.3f");
										}
										if (
											ctx_r !== undefined &&
											ctx_r !== false &&
											value$2 !== v_rof$2
										) {
											setIndex(
												outc,
												ci,
												first(
													method(builder$3, "cell", value$2, v_rof$2, attrs$1),
												),
											);
										} else {
											setIndex(outc, ci, v_norm$1);
										}
										col_idx = col_idx + 1;
									}
									table_insert(
										out$4,
										...results(
											field(builder$3, "row")(
												outc,
												length(cells$1),
												formula_env$4,
											),
										),
									);
								} else {
									table_insert(out$4, line$1);
								}
							}
						}
						return table_concat(out$4, "\x0a");
					};
					let get_attr;
					get_attr = (attrs$2, attr_name) => {
						let $1, $2;
						return ($2 =
							($1 = first(
								string_match(
									self(attrs$2),
									text(attr_name) + "%s*=%s*\x22([^\x22]+)\x22",
								),
							)) !== undefined && $1 !== false
								? $1
								: first(
										string_match(
											self(attrs$2),
											text(attr_name) + "%s*=%s*'([^']+)'",
										),
									)) !== undefined && $2 !== false
							? $2
							: first(
									string_match(
										self(attrs$2),
										text(attr_name) + "%s*=%s*([^%s\x22'/>]+)",
									),
								);
					};
					let finalize_output;
					finalize_output = (o, ctx$6) => {
						let uses = new Table();
						let named = new Table();
						let _290_;
						_290_ = (name$15) => {
							let $1;
							setIndex(
								uses,
								name$15,
								number(
									($1 = index(uses, name$15)) !== undefined && $1 !== false
										? $1
										: 0,
								) + 1,
							);
							return undefined;
						};
						gsub_dollars(o, field(ctx$6, "formula-env"), _290_);
						let _291_;
						_291_ = (name$16) => {
							let $1, $2, $3, $4, $5, $6, $7;
							let r$2 = eval_var_name(name$16, ctx$6);
							if (r$2 === undefined) {
								if (string_find_first(self(name$16), "^FNC%-") !== undefined) {
									return "";
								} else {
									return undefined;
								}
							} else {
								if (type(r$2) === "number") {
									return fmt(r$2);
								} else {
									let attrs$3, body$4;
									if (gt(index(uses, name$16), 1)) {
										$1 = string_match(
											self(r$2),
											"^%s*<ref%s*([^>]*)>(.-)</ref>%s*$",
										);
										$2 = nth($1, 0);
										$3 = nth($1, 1);
										attrs$3 = $2;
										body$4 = $3;
									} else {
										$4 = undefined;
										$5 = undefined;
										attrs$3 = $4;
										body$4 = $5;
									}
									if (attrs$3 !== undefined && attrs$3 !== false) {
										let group = get_attr(attrs$3, "group");
										let group_attr;
										if (group !== undefined && group !== false) {
											group_attr = " group=\x22" + text(group) + "\x22";
										} else {
											group_attr = "";
										}
										let ref_name =
											($6 = get_attr(attrs$3, "name")) !== undefined &&
											$6 !== false
												? $6
												: string_lower(
														string_gsub_first(self(name$16), "[^%a%d]", ""),
													);
										let tag =
											"<ref" +
											text(group_attr) +
											" name=\x22" +
											text(ref_name) +
											"\x22";
										if (
											($7 = index(named, name$16)) !== undefined &&
											$7 !== false
										) {
											return tag + "/>";
										} else {
											setIndex(named, name$16, true);
											return tag + ">" + text(body$4) + "</ref>";
										}
									} else {
										if (string_find_first(r$2, "$", 1, true) !== undefined) {
											return expand_dollars("$" + text(name$16) + "$", ctx$6);
										} else {
											return r$2;
										}
									}
								}
							}
						};
						return gsub_dollars(o, field(ctx$6, "formula-env"), _291_);
					};
					let finish;
					finish = (text$8, ctx$7) => {
						let $1;
						let out$5 = finalize_output(text$8, ctx$7);
						if (($1 = first(next(failed))) !== undefined && $1 !== false) {
							return string_gsub_first(self(out$5), "\x01", "$");
						} else {
							return out$5;
						}
					};
					let walk_page;
					walk_page = (content$1, cfg$4, frame$1, builder$4) => {
						let $1, $2, $3, $4, $5, $6;
						failed = new Table();
						let spans = field(wikitable, "find-table-spans")(content$1);
						let parsed$3 = new Table();
						let prefixes = new Table();
						let pres = new Table();
						let rc_names$1;
						{
							let tbl_21_$2 = new Table();
							for (const [k$4, v$3] of pairs(field(cfg$4, "vars"))) {
								if (v$3 === undefined) continue;
								let k_22_$2, v_23_$2;
								if (v$3 === "$FNC-RECURSION$") {
									$1 = string_sub(self(k$4), 2, -2);
									$2 = true;
									k_22_$2 = $1;
									v_23_$2 = $2;
								} else {
									$3 = undefined;
									$4 = undefined;
									k_22_$2 = $3;
									v_23_$2 = $4;
								}
								if (k_22_$2 !== undefined && v_23_$2 !== undefined) {
									setIndex(tbl_21_$2, k_22_$2, v_23_$2);
								}
							}
							rc_names$1 = tbl_21_$2;
						}
						let result = new Table();
						if (
							string_find_first(self(content$1), "$FNC-RECURSION$", 1, true) !==
							undefined
						) {
							setIndex(rc_names$1, "FNC-RECURSION", true);
						}
						let cursor = 1;
						let tabs$1 = new Table().set("inner", "");
						for (
							let _$9 = 1, $list = ipairs(spans), span;
							(span = $list[_$9]) !== undefined;
							_$9++
						) {
							let pre = string_sub(
								self(content$1),
								cursor,
								number(field(span, "start")) - 1,
							);
							let prefix$6 = first(next_tab_21(pre, tabs$1));
							let ast$1 = field(wikitable, "parse-table")(field(span, "text"));
							setIndex(
								ast$1,
								"index",
								field(config$1, "index-overrides")(
									field(cfg$4, "vars"),
									prefix$6,
								),
							);
							table_insert(pres, pre);
							table_insert(parsed$3, ast$1);
							table_insert(prefixes, prefix$6);
							cursor = number(field(span, "stop")) + 1;
						}
						let parse_cache$1 = new Table();
						let page_cache$1 = field(tablecache, "build-page-cache")(
							parsed$3,
							prefixes,
							cfg$4,
						);
						let tabs0 = new Table();
						for (
							let i$3 = 1, $list = ipairs(parsed$3), ast$2;
							(ast$2 = $list[i$3]) !== undefined;
							i$3++
						) {
							let prefix$7 = index(prefixes, i$3);
							if (!(
								($5 = index(tabs0, prefix$7)) !== undefined && $5 !== false
							)) {
								let ctx_n$1 = tab_ctx(
									cfg$4,
									prefix$7,
									parse_cache$1,
									frame$1,
									page_cache$1,
								);
								let ctx_r$1;
								if (
									($6 = first(next(field(cfg$4, "rof-cols")))) !== undefined &&
									$6 !== false
								) {
									let tbl_21_$3 = new Table();
									for (const [k$5, v$4] of pairs(ctx_n$1)) {
										if (v$4 === undefined) continue;
										let k_22_$3 = k$5,
											v_23_$3 = v$4;
										if (k_22_$3 !== undefined && v_23_$3 !== undefined) {
											setIndex(tbl_21_$3, k_22_$3, v_23_$3);
										}
									}
									ctx_r$1 = tbl_21_$3;
								} else {
									ctx_r$1 = undefined;
								}
								if (ctx_r$1 !== undefined && ctx_r$1 !== false) {
									setIndex(ctx_r$1, "rof?", true);
								}
								setIndex(
									tabs0,
									prefix$7,
									listOf([undefined, ctx_n$1, ctx_r$1]),
								);
							}
							let _let_306_ = index(tabs0, prefix$7);
							let ctx$8 = index(_let_306_, 1);
							enter_table_21(ctx$8, ast$2, field(ctx$8, "row"));
							name_headers_21(ast$2, ctx$8, cfg$4);
						}
						for (
							let i$4 = 1, $list = ipairs(spans), span$1;
							(span$1 = $list[i$4]) !== undefined;
							i$4++
						) {
							table_insert(result, index(pres, i$4));
							let _let_307_ = index(tabs0, index(prefixes, i$4));
							let ctx_n$2 = index(_let_307_, 1);
							let ctx_r$2 = index(_let_307_, 2);
							table_insert(
								result,
								process_table(
									field(span$1, "text"),
									index(parsed$3, i$4),
									ctx_n$2,
									ctx_r$2,
									cfg$4,
									builder$4,
									rc_names$1,
								),
							);
						}
						table_insert(result, string_sub(self(content$1), cursor));
						return [
							table_concat(result),
							tab_ctx(
								cfg$4,
								field(cfg$4, "prefix"),
								parse_cache$1,
								frame$1,
								page_cache$1,
							),
							parsed$3,
						];
					};
					let build_out;
					build_out = (content$2, cfg$5, frame$2, builder$5) => {
						let $1;
						$1 = walk_page(content$2, cfg$5, frame$2, builder$5);
						let text$9 = nth($1, 0),
							ctx$9 = nth($1, 1);
						return trim$1(finish(text$9, ctx$9));
					};
					let blank_byte_3f;
					blank_byte_3f = (b$3) => {
						return b$3 === 32 || b$3 === 9;
					};
					let strip_var_blocks;
					strip_var_blocks = (content$3) => {
						let $1, $2;
						let c$2 = tostring(
							content$3 !== undefined && content$3 !== false ? content$3 : "",
						);
						let out$6 = new Table();
						let cursor$1 = 1;
						let pos$3 = 1;
						let more = true;
						while (more) {
							let p = string_find_first(c$2, "<var>", pos$3, true);
							let q$1 =
								p !== undefined && p !== false
									? string_find_first(c$2, "</var>", number(p) + 5, true)
									: p;
							if (!(q$1 !== undefined)) {
								more = false;
							} else {
								let s$6 = p;
								while (
									gt(s$6, cursor$1) &&
									($1 = blank_byte_3f(string_byte(c$2, number(s$6) - 1))) !==
										undefined &&
									$1 !== false
								) {
									s$6 = number(s$6) - 1;
								}
								let e = number(q$1) + 6;
								while (
									($2 = blank_byte_3f(string_byte(c$2, e))) !== undefined &&
									$2 !== false
								) {
									e = e + 1;
								}
								if (string_byte(c$2, e) === 10) {
									e = e + 1;
								}
								table_insert(out$6, string_sub(c$2, cursor$1, number(s$6) - 1));
								cursor$1 = e;
								pos$3 = e;
							}
						}
						table_insert(out$6, string_sub(c$2, cursor$1));
						return table_concat(out$6);
					};
					let render_page;
					render_page = (content$4, frame$3, _3fopts) => {
						let $1, $2, $3;
						let opts =
							_3fopts !== undefined && _3fopts !== false
								? _3fopts
								: new Table();
						$2 = field(config$1, "parse-page-config")(
							content$4,
							($1 = field(opts, "prefix")) !== undefined && $1 !== false
								? $1
								: "",
						);
						let cfg$6 = nth($2, 0),
							is_fse$4 = nth($2, 1);
						let body$5 = strip_var_blocks(content$4);
						let has_rof = first(next(field(cfg$6, "rof-cols")));
						let builder$6 = new_toggle_builder(field(opts, "seed"));
						let out$7 = build_out(body$5, cfg$6, frame$3, builder$6);
						let fse_3f =
							is_fse$4 !== undefined && is_fse$4 !== false
								? is_fse$4
								: field(opts, "is-fse");
						if (has_rof !== undefined && has_rof !== false) {
							return wrap_rofbug(out$7, builder$6, fse_3f);
						} else {
							if (fse_3f !== undefined && fse_3f !== false) {
								let editor$1 =
									($3 = make_editor_btn_html(true)) !== undefined &&
									$3 !== false
										? $3
										: "";
								return (
									"<div class=\x22rofbug-wrapper\x22>" +
									text(editor$1) +
									"</div>\x0a" +
									text(out$7)
								);
							} else {
								return out$7;
							}
						}
					};
					return new Table()
						.set("fmt", fmt)
						.set("new-toggle-builder", new_toggle_builder)
						.set("next-cell-toggle!", next_cell_toggle_21)
						.set("rof-cell-html", rof_cell_html)
						.set("make-editor-btn-html", make_editor_btn_html)
						.set("wrap-rofbug", wrap_rofbug)
						.set("hide-failed", hide_failed)
						.set("finish", finish)
						.set("walk-page", walk_page)
						.set("build-out", build_out)
						.set("strip-var-blocks", strip_var_blocks)
						.set("render-page", render_page);
				});
				const require$parser = once(() => {
					let _local_49_ = require$lexer();
					let lex = field(_local_49_, "lex");
					let config$2 = require$config();
					let parse_additive;
					let at$1;
					at$1 = (tokens, pos$4) => {
						return index(tokens, pos$4);
					};
					let tok_type;
					tok_type = (tok) => {
						return tok !== undefined && tok !== false
							? field(tok, "type")
							: tok;
					};
					let tok_op_3f;
					tok_op_3f = (tokens$1, pos$5, op) => {
						let $1;
						let tok$1 = at$1(tokens$1, pos$5);
						return ($1 =
							tok$1 !== undefined && tok$1 !== false
								? field(tok$1, "type") === "op"
								: tok$1) !== undefined && $1 !== false
							? field(tok$1, "value") === op
							: $1;
					};
					let tok_binop_3f;
					tok_binop_3f = (tokens$2, pos$6, ops) => {
						let $1;
						let tok$2 = at$1(tokens$2, pos$6);
						return ($1 =
							tok$2 !== undefined && tok$2 !== false
								? field(tok$2, "type") === "op"
								: tok$2) !== undefined && $1 !== false
							? string_find_first(self(ops), field(tok$2, "value"), 1, true)
							: $1;
					};
					let unexpected;
					unexpected = (tok$3) => {
						let $1;
						if (!(tok$3 !== undefined && tok$3 !== false)) {
							return "parser: unexpected end of input";
						} else {
							let _50_;
							if (($1 = field(tok$3, "value")) !== undefined && $1 !== false) {
								_50_ = " value=" + tostring(field(tok$3, "value"));
							} else {
								_50_ = "";
							}
							return (
								"parser: unexpected token type=" +
								tostring(field(tok$3, "type")) +
								text(_50_)
							);
						}
					};
					let byte$2 = string_byte;
					let ws_byte$1 = new Table()
						.set(32, true)
						.set(9, true)
						.set(10, true)
						.set(11, true)
						.set(12, true)
						.set(13, true);
					let trim$2;
					trim$2 = (s$7) => {
						let $1, $2;
						let str$2 = tostring(s$7 !== undefined && s$7 !== false ? s$7 : "");
						if (
							(($1 = index(ws_byte$1, string_byte(str$2, 1))) !== undefined &&
								$1 !== false) ||
							(($2 = index(ws_byte$1, string_byte(str$2, -1))) !== undefined &&
								$2 !== false)
						) {
							return first(string_match(str$2, "^%s*(.-)%s*$"));
						} else {
							return str$2;
						}
					};
					let literal_raw_3f;
					literal_raw_3f = (raw$8) => {
						let $1;
						let s$8 = trim$2(raw$8);
						let b$4 = string_byte(s$8, 1);
						if (b$4 === 60 || b$4 === 91) {
							return ($1 = first(string_match(self(s$8), "^<ref[%s/>]"))) !==
								undefined && $1 !== false
								? $1
								: first(string_match(self(s$8), "^%[%[[^%[%]]+%]%]$"));
						} else {
							return undefined;
						}
					};
					let extract_mw_expr;
					extract_mw_expr = (raw$9) => {
						let s$9 = trim$2(raw$9);
						if (string_byte(s$9, 1) === 123) {
							return string_match(self(s$9), "^{{#expr:(.*)}}%s*$");
						} else {
							return undefined;
						}
					};
					let mw_expr_body_3f;
					mw_expr_body_3f = (raw$10) => {
						return first(extract_mw_expr(raw$10)) !== undefined;
					};
					let wikitext_body_3f;
					wikitext_body_3f = (raw$11) => {
						let $1, $2;
						return ($1 = string_find_first(self(raw$11), "{{", 1, true)) !==
							undefined && $1 !== false
							? !(($2 = mw_expr_body_3f(raw$11)) !== undefined && $2 !== false)
							: $1;
					};
					let config_varref_3f;
					config_varref_3f = (name$17) => {
						let $1;
						if (string_byte(name$17, 1) === 70) {
							return ($1 = first(string_match(self(name$17), "^FNC%-"))) !==
								undefined && $1 !== false
								? $1
								: first(string_match(self(name$17), "^FSE%-"));
						} else {
							return undefined;
						}
					};
					let cycle_message;
					cycle_message = (stack, name$18) => {
						let parts$1 = new Table();
						let started = false;
						for (
							let _$10 = 1, $list = ipairs(stack), n$4;
							(n$4 = $list[_$10]) !== undefined;
							_$10++
						) {
							if (started || n$4 === name$18) {
								started = true;
								table_insert(parts$1, n$4);
							}
						}
						table_insert(parts$1, name$18);
						return "cyclic $VAR$ reference: " + table_concat(parts$1, " -> ");
					};
					let stack_push;
					stack_push = (stack$1, name$19) => {
						return table_insert(stack$1, name$19);
					};
					let stack_pop;
					stack_pop = (stack$2) => {
						return table_remove(stack$2);
					};
					let stack_has_3f;
					stack_has_3f = (stack$3, name$20) => {
						let found = false;
						for (
							let _$11 = 1, $list = ipairs(stack$3), n$5;
							(n$5 = $list[_$11]) !== undefined;
							_$11++
						) {
							if (found) {
								break;
							}
							if (n$5 === name$20) {
								found = true;
							}
						}
						return found;
					};
					let parse_pin_parts;
					parse_pin_parts = (name$21) => {
						let $1, $2;
						if (
							!(string_find_first(self(name$21), "@", 1, true) !== undefined)
						) {
							return [name$21, undefined, undefined];
						} else {
							$1 = string_match(self(name$21), "^(.-)@(%d+)@(.+)$");
							let base$1 = nth($1, 0),
								lvl = nth($1, 1),
								br = nth($1, 2);
							if (base$1 !== undefined && base$1 !== false) {
								return [base$1, tonumber(lvl), br];
							} else {
								$2 = string_match(self(name$21), "^(.-)@(%d+)$");
								let base2 = nth($2, 0),
									lvl2 = nth($2, 1);
								if (base2 !== undefined && base2 !== false) {
									return [base2, tonumber(lvl2), undefined];
								} else {
									return [name$21, undefined, undefined];
								}
							}
						}
					};
					let total_ref;
					total_ref = (base$2) => {
						if (string_byte(base$2, 1) === 70) {
							return string_match(self(base$2), "^FNC%-TOTAL%-(.+)$");
						} else {
							return undefined;
						}
					};
					let array_node;
					array_node = (raw$12) => {
						let _63_;
						_63_ = () => {
							let tbl_26_$2 = new Table();
							let i_27_$2 = 0;
							for (
								let _$12 = 1,
									$list = ipairs(field(config$2, "split-semi")(raw$12)),
									el;
								(el = $list[_$12]) !== undefined;
								_$12++
							) {
								let val_28_$2 =
									tonumber(string_gsub_first(self(el), ",", "")) ?? el;
								if (undefined !== val_28_$2) {
									i_27_$2 = i_27_$2 + 1;
									setIndex(tbl_26_$2, i_27_$2, val_28_$2);
								}
							}
							return tbl_26_$2;
						};
						return listOf([undefined, "array", _63_()]);
					};
					let expand_varref;
					let parse_formula;
					let parse_var;
					let special_varref_3f;
					special_varref_3f = (base$3, pin_lvl$1) => {
						let $1, $2;
						return ($2 =
							($1 =
								pin_lvl$1 !== undefined && pin_lvl$1 !== false
									? pin_lvl$1
									: base$3 === "FNC-TOTALPRICE") !== undefined && $1 !== false
								? $1
								: first(total_ref(base$3))) !== undefined && $2 !== false
							? $2
							: config_varref_3f(base$3);
					};
					let expand_user_macros;
					expand_user_macros = (raw$13, var_env, stack$4) => {
						if (
							!(var_env !== undefined && var_env !== false) ||
							!(
								string_find_first(
									tostring(
										raw$13 !== undefined && raw$13 !== false ? raw$13 : "",
									),
									"$",
									1,
									true,
								) !== undefined
							)
						) {
							return tostring(
								raw$13 !== undefined && raw$13 !== false ? raw$13 : "",
							);
						} else {
							let _65_;
							_65_ = (name$22) => {
								let $1, $2, $3, $4;
								$1 = parse_pin_parts(name$22);
								let base$4 = nth($1, 0),
									pin_lvl$2 = nth($1, 1),
									_$13 = nth($1, 2);
								if (
									($2 = special_varref_3f(base$4, pin_lvl$2)) !== undefined &&
									$2 !== false
								) {
									return "$" + text(name$22) + "$";
								} else {
									let body$6 = index(var_env, base$4);
									if (body$6 === undefined) {
										error("undefined variable: $" + text(base$4) + "$");
									}
									if (
										string_find_first(self(body$6), ";", 1, true) !==
											undefined ||
										(($3 = mw_expr_body_3f(body$6)) !== undefined &&
											$3 !== false)
									) {
										return "$" + text(name$22) + "$";
									} else {
										if (
											($4 = stack_has_3f(stack$4, base$4)) !== undefined &&
											$4 !== false
										) {
											error(cycle_message(stack$4, base$4));
										}
										stack_push(stack$4, base$4);
										let out$8 = expand_user_macros(body$6, var_env, stack$4);
										stack_pop(stack$4);
										return out$8;
									}
								}
							};
							return string_gsub_first(
								tostring(
									raw$13 !== undefined && raw$13 !== false ? raw$13 : "",
								),
								"%$([^%$]+)%$",
								_65_,
							);
						}
					};
					let _71_;
					_71_ = (name$23, var_env$1, parse_cache$2, parsing_stack) => {
						let $1, $2, $3, $4;
						let case_72_ = index(parse_cache$2, name$23);
						if (case_72_ === undefined) {
							$1 = parse_pin_parts(name$23);
							let base$5 = nth($1, 0),
								pin_lvl$3 = nth($1, 1),
								_$14 = nth($1, 2);
							if (
								(pin_lvl$3 !== undefined && pin_lvl$3 !== false) ||
								base$5 === "FNC-TOTALPRICE" ||
								(($2 = first(total_ref(base$5))) !== undefined && $2 !== false)
							) {
								let ast$3 = expand_varref(
									name$23,
									var_env$1,
									parse_cache$2,
									parsing_stack,
								);
								setIndex(parse_cache$2, name$23, ast$3);
								return ast$3;
							} else {
								if (
									($3 = stack_has_3f(parsing_stack, name$23)) !== undefined &&
									$3 !== false
								) {
									error(cycle_message(parsing_stack, name$23));
								}
								let raw$14 = index(var_env$1, name$23);
								if (raw$14 === undefined) {
									error("undefined variable: $" + text(name$23) + "$");
								}
								if (
									string_find_first(self(raw$14), ";", 1, true) !== undefined
								) {
									let ast$4;
									if (
										($4 = field(config$2, "is-numeric-array-body")(raw$14)) !==
											undefined &&
										$4 !== false
									) {
										ast$4 = array_node(raw$14);
									} else {
										ast$4 = listOf([undefined, "literal", raw$14]);
									}
									setIndex(parse_cache$2, name$23, ast$4);
									return ast$4;
								} else {
									stack_push(parsing_stack, name$23);
									let ast$5 = parse_formula(
										raw$14,
										var_env$1,
										parse_cache$2,
										parsing_stack,
									);
									stack_pop(parsing_stack);
									setIndex(parse_cache$2, name$23, ast$5);
									return ast$5;
								}
							}
						} else {
							if (undefined !== case_72_) {
								let ast$6 = case_72_;
								return ast$6;
							} else {
								return undefined;
							}
						}
					};
					parse_var = _71_;
					let _79_;
					_79_ = (name$24, var_env$2, parse_cache$3, parsing_stack$1) => {
						let $1, $2;
						$1 = parse_pin_parts(name$24);
						let base$6 = nth($1, 0),
							pin_lvl$4 = nth($1, 1),
							pin_br = nth($1, 2);
						let raw$15 =
							var_env$2 !== undefined && var_env$2 !== false
								? index(var_env$2, base$6)
								: var_env$2;
						let inner$2;
						if (base$6 === "FNC-TOTALPRICE") {
							inner$2 = listOf([undefined, "intrinsic", "totalprice"]);
						} else {
							let total = first(total_ref(base$6));
							if (total !== undefined && total !== false) {
								inner$2 = listOf([undefined, "intrinsic", "total", total]);
							} else {
								if (
									($2 = config_varref_3f(base$6)) !== undefined &&
									$2 !== false
								) {
									inner$2 = listOf([undefined, "varref", base$6]);
								} else {
									if (
										pin_lvl$4 !== undefined &&
										pin_lvl$4 !== false &&
										raw$15 !== undefined &&
										raw$15 !== false &&
										string_find_first(self(raw$15), ";", 1, true) !== undefined
									) {
										inner$2 = array_node(raw$15);
									} else {
										if (
											pin_lvl$4 !== undefined &&
											pin_lvl$4 !== false &&
											!(raw$15 !== undefined && raw$15 !== false) &&
											string_find_first(self(base$6), ".", 1, true) !==
												undefined
										) {
											inner$2 = parse_formula(
												base$6,
												var_env$2,
												parse_cache$3,
												parsing_stack$1,
											);
										} else {
											inner$2 = parse_var(
												base$6,
												var_env$2,
												parse_cache$3,
												parsing_stack$1,
											);
										}
									}
								}
							}
						}
						if (pin_lvl$4 !== undefined && pin_lvl$4 !== false) {
							return listOf([undefined, "pin", pin_lvl$4, pin_br, inner$2]);
						} else {
							return inner$2;
						}
					};
					expand_varref = _79_;
					let parse_primary;
					parse_primary = (
						tokens$3,
						pos$7,
						var_env$3,
						parse_cache$4,
						parsing_stack$2,
					) => {
						let $1;
						let head = at$1(tokens$3, pos$7);
						if (!(head !== undefined && head !== false)) {
							return error("parser: expected expression, got end of input");
						} else {
							if (field(head, "type") === "num") {
								return [
									listOf([undefined, "num", field(head, "value")]),
									number(pos$7) + 1,
								];
							} else {
								if (field(head, "type") === "ident") {
									return [
										listOf([undefined, "ident", field(head, "value")]),
										number(pos$7) + 1,
									];
								} else {
									if (field(head, "type") === "dotref") {
										return [
											listOf([
												undefined,
												"dotref",
												field(head, "table"),
												field(head, "col"),
											]),
											number(pos$7) + 1,
										];
									} else {
										if (field(head, "type") === "varref") {
											if (var_env$3 !== undefined && var_env$3 !== false) {
												return [
													expand_varref(
														field(head, "value"),
														var_env$3,
														parse_cache$4,
														parsing_stack$2,
													),
													number(pos$7) + 1,
												];
											} else {
												return [
													listOf([undefined, "varref", field(head, "value")]),
													number(pos$7) + 1,
												];
											}
										} else {
											if (field(head, "type") === "lparen") {
												$1 = parse_additive(
													tokens$3,
													number(pos$7) + 1,
													var_env$3,
													parse_cache$4,
													parsing_stack$2,
												);
												let inner$3 = nth($1, 0),
													p2 = nth($1, 1);
												if (tok_type(at$1(tokens$3, p2)) !== "rparen") {
													return error("parser: missing closing ')'");
												} else {
													return [inner$3, number(p2) + 1];
												}
											} else {
												return error(unexpected(head));
											}
										}
									}
								}
							}
						}
					};
					let parse_postfix;
					parse_postfix = (
						tokens$4,
						pos$8,
						var_env$4,
						parse_cache$5,
						parsing_stack$3,
					) => {
						let $1, $2, $3;
						$1 = parse_primary(
							tokens$4,
							pos$8,
							var_env$4,
							parse_cache$5,
							parsing_stack$3,
						);
						let ast$7 = nth($1, 0),
							p$1 = nth($1, 1);
						while (
							(($2 = tok_op_3f(tokens$4, p$1, "++")) !== undefined &&
								$2 !== false) ||
							(($3 = tok_op_3f(tokens$4, p$1, "--")) !== undefined &&
								$3 !== false)
						) {
							let op$1 = field(at$1(tokens$4, p$1), "value");
							if (op$1 === "++") {
								ast$7 = listOf([
									undefined,
									"binop",
									"+",
									ast$7,
									listOf([undefined, "num", 1]),
								]);
							} else {
								ast$7 = listOf([
									undefined,
									"binop",
									"-",
									ast$7,
									listOf([undefined, "num", 1]),
								]);
							}
							p$1 = number(p$1) + 1;
						}
						return [ast$7, p$1];
					};
					let parse_unary;
					parse_unary = (
						tokens$5,
						pos$9,
						var_env$5,
						parse_cache$6,
						parsing_stack$4,
					) => {
						let $1, $2;
						if (
							($1 = tok_op_3f(tokens$5, pos$9, "-")) !== undefined &&
							$1 !== false
						) {
							$2 = parse_unary(
								tokens$5,
								number(pos$9) + 1,
								var_env$5,
								parse_cache$6,
								parsing_stack$4,
							);
							let inner$4 = nth($2, 0),
								p2$1 = nth($2, 1);
							return [listOf([undefined, "unop", "-", inner$4]), p2$1];
						} else {
							return parse_postfix(
								tokens$5,
								pos$9,
								var_env$5,
								parse_cache$6,
								parsing_stack$4,
							);
						}
					};
					let parse_pow;
					parse_pow = (
						tokens$6,
						pos$10,
						var_env$6,
						parse_cache$7,
						parsing_stack$5,
					) => {
						let $1, $2, $3;
						$1 = parse_unary(
							tokens$6,
							pos$10,
							var_env$6,
							parse_cache$7,
							parsing_stack$5,
						);
						let lhs = nth($1, 0),
							p1 = nth($1, 1);
						if (
							($2 = tok_op_3f(tokens$6, p1, "**")) !== undefined &&
							$2 !== false
						) {
							$3 = parse_pow(
								tokens$6,
								number(p1) + 1,
								var_env$6,
								parse_cache$7,
								parsing_stack$5,
							);
							let rhs = nth($3, 0),
								p2$2 = nth($3, 1);
							return [listOf([undefined, "pow", lhs, rhs]), p2$2];
						} else {
							return [lhs, p1];
						}
					};
					let parse_multiplicative;
					parse_multiplicative = (
						tokens$7,
						pos$11,
						var_env$7,
						parse_cache$8,
						parsing_stack$6,
					) => {
						let $1, $2, $3;
						$1 = parse_pow(
							tokens$7,
							pos$11,
							var_env$7,
							parse_cache$8,
							parsing_stack$6,
						);
						let lhs$1 = nth($1, 0),
							p$2 = nth($1, 1);
						while (
							($2 = tok_binop_3f(tokens$7, p$2, "*/%")) !== undefined &&
							$2 !== false
						) {
							let op$2 = field(at$1(tokens$7, p$2), "value");
							$3 = parse_pow(
								tokens$7,
								number(p$2) + 1,
								var_env$7,
								parse_cache$8,
								parsing_stack$6,
							);
							let rhs$1 = nth($3, 0),
								p2$3 = nth($3, 1);
							lhs$1 = listOf([undefined, "binop", op$2, lhs$1, rhs$1]);
							p$2 = p2$3;
						}
						return [lhs$1, p$2];
					};
					let _89_;
					_89_ = (
						tokens$8,
						pos$12,
						var_env$8,
						parse_cache$9,
						parsing_stack$7,
					) => {
						let $1, $2, $3;
						$1 = parse_multiplicative(
							tokens$8,
							pos$12,
							var_env$8,
							parse_cache$9,
							parsing_stack$7,
						);
						let lhs$2 = nth($1, 0),
							p$3 = nth($1, 1);
						while (
							($2 = tok_binop_3f(tokens$8, p$3, "+-")) !== undefined &&
							$2 !== false
						) {
							let op$3 = field(at$1(tokens$8, p$3), "value");
							$3 = parse_multiplicative(
								tokens$8,
								number(p$3) + 1,
								var_env$8,
								parse_cache$9,
								parsing_stack$7,
							);
							let rhs$2 = nth($3, 0),
								p2$4 = nth($3, 1);
							lhs$2 = listOf([undefined, "binop", op$3, lhs$2, rhs$2]);
							p$3 = p2$4;
						}
						return [lhs$2, p$3];
					};
					parse_additive = _89_;
					let parse;
					parse = (tokens$9) => {
						let $1;
						if (
							!(tokens$9 !== undefined && tokens$9 !== false) ||
							length(tokens$9) === 0
						) {
							error("parser: empty token list");
						}
						$1 = parse_additive(tokens$9, 1, undefined, undefined, undefined);
						let ast$8 = nth($1, 0),
							pos$13 = nth($1, 1);
						if (le(pos$13, length(tokens$9))) {
							error(unexpected(at$1(tokens$9, pos$13)));
						}
						return ast$8;
					};
					let parse_string;
					parse_string = (s$10) => {
						return parse(lex(s$10));
					};
					let _92_;
					_92_ = (raw$16, var_env$9, parse_cache$10, parsing_stack$8) => {
						let $1, $2, $3, $4, $5;
						if (($1 = literal_raw_3f(raw$16)) !== undefined && $1 !== false) {
							return listOf([undefined, "literal", raw$16]);
						} else {
							let expr_body = first(extract_mw_expr(raw$16));
							if (expr_body !== undefined && expr_body !== false) {
								return listOf([undefined, "mw-expr", expr_body]);
							} else {
								if (
									($2 = wikitext_body_3f(raw$16)) !== undefined &&
									$2 !== false
								) {
									return listOf([undefined, "wikitext", raw$16]);
								} else {
									let stack$5 =
										parsing_stack$8 !== undefined && parsing_stack$8 !== false
											? parsing_stack$8
											: new Table();
									let expanded = expand_user_macros(raw$16, var_env$9, stack$5);
									if (
										($3 = literal_raw_3f(expanded)) !== undefined &&
										$3 !== false
									) {
										return listOf([undefined, "literal", expanded]);
									} else {
										let eb = first(extract_mw_expr(expanded));
										if (eb !== undefined && eb !== false) {
											return listOf([undefined, "mw-expr", eb]);
										} else {
											if (
												($4 = wikitext_body_3f(expanded)) !== undefined &&
												$4 !== false
											) {
												return listOf([undefined, "wikitext", expanded]);
											} else {
												let tokens$10 = lex(expanded);
												if (length(tokens$10) === 0) {
													error("parser: empty formula");
												}
												$5 = parse_additive(
													tokens$10,
													1,
													var_env$9,
													parse_cache$10,
													stack$5,
												);
												let ast$9 = nth($5, 0),
													pos$14 = nth($5, 1);
												if (le(pos$14, length(tokens$10))) {
													error(unexpected(at$1(tokens$10, pos$14)));
												}
												if (
													length(tokens$10) === 1 &&
													field(index(tokens$10, 1), "type") === "ident"
												) {
													return listOf([
														undefined,
														"soft-ident",
														field(index(tokens$10, 1), "value"),
													]);
												} else {
													return ast$9;
												}
											}
										}
									}
								}
							}
						}
					};
					parse_formula = _92_;
					return new Table()
						.set("parse", parse)
						.set("parse-string", parse_string)
						.set("parse-formula", parse_formula)
						.set("parse-var", parse_var)
						.set("parse-pin-parts", parse_pin_parts)
						.set("literal-raw?", literal_raw_3f)
						.set("mw-expr-body?", mw_expr_body_3f)
						.set("extract-mw-expr", extract_mw_expr)
						.set("config-varref?", config_varref_3f);
				});
				const require$lexer = once(() => {
					let byte$3 = string_byte;
					let find$2 = string_find;
					let sub$2 = string_sub;
					let tinsert = table_insert;
					let trim$3;
					trim$3 = (str$3) => {
						return string_match(self(str$3), "^%s*(.-)%s*$");
					};
					let digit_3f;
					digit_3f = (b$5) => {
						return b$5 !== undefined && b$5 !== false
							? le(48, b$5) && le(b$5, 57)
							: b$5;
					};
					let alnum_3f;
					alnum_3f = (b$6) => {
						return b$6 !== undefined && b$6 !== false
							? (le(48, b$6) && le(b$6, 57)) ||
									(le(65, b$6) && le(b$6, 90)) ||
									(le(97, b$6) && le(b$6, 122))
							: b$6;
					};
					let skip_ws;
					skip_ws = (s$11, i$5) => {
						let $1;
						$1 = string_find(s$11, "^%s*", i$5);
						let _$15 = nth($1, 0),
							e$1 = nth($1, 1);
						return number(e$1) + 1;
					};
					let read_number;
					read_number = (s$12, i$6) => {
						let $1, $2, $3;
						let lead$1 = string_byte(s$12, i$6) === 46;
						let start;
						if (lead$1) {
							start = number(i$6) + 1;
						} else {
							start = i$6;
						}
						$1 = string_find(s$12, "^[%d,_]*", start);
						let _$16 = nth($1, 0),
							e$2 = nth($1, 1);
						let j$1;
						if (
							!lead$1 &&
							string_byte(s$12, number(e$2) + 1) === 46 &&
							($2 = digit_3f(string_byte(s$12, number(e$2) + 2))) !==
								undefined &&
							$2 !== false
						) {
							$3 = string_find(s$12, "^[%d,_]*", number(e$2) + 2);
							let _0 = nth($3, 0),
								e2 = nth($3, 1);
							j$1 = number(e2) + 1;
						} else {
							j$1 = number(e$2) + 1;
						}
						let raw$17 = string_sub(s$12, i$6, number(j$1) - 1);
						let n$6 =
							tonumber(raw$17) ??
							tonumber(string_gsub_first(raw$17, "[,_]", ""));
						if (!(n$6 !== undefined && n$6 !== false)) {
							error("lexer: invalid number `" + raw$17 + "`");
						}
						return [new Table().set("type", "num").set("value", n$6), j$1];
					};
					let read_varref;
					read_varref = (s$13, i$7) => {
						let close = string_find_first(s$13, "$", number(i$7) + 1, true);
						if (!(close !== undefined)) {
							error("lexer: unclosed $ starting at position " + tostring(i$7));
						}
						let inner$5 = string_sub(s$13, number(i$7) + 1, number(close) - 1);
						if (inner$5 === "") {
							error("lexer: empty $...$ at position " + tostring(i$7));
						}
						return [
							new Table().set("type", "varref").set("value", inner$5),
							number(close) + 1,
						];
					};
					let read_wikilink_span;
					read_wikilink_span = (s$14, i$8) => {
						let close$1 = string_find_first(s$14, "]]", number(i$8) + 2, true);
						if (!(close$1 !== undefined)) {
							error("lexer: unclosed [[ starting at position " + tostring(i$8));
						}
						let inner$6 = first(
							trim$3(string_sub(s$14, number(i$8) + 2, number(close$1) - 1)),
						);
						let p$4 = string_find_first(inner$6, "|", 1, true);
						let cut;
						if (p$4 !== undefined && gt(p$4, 1)) {
							cut = string_sub(inner$6, 1, number(p$4) - 1);
						} else {
							cut = inner$6;
						}
						let name$25 = first(trim$3(cut));
						if (name$25 === "") {
							error("lexer: empty [[...]] at position " + tostring(i$8));
						}
						return [name$25, number(close$1) + 2];
					};
					let read_wikilink;
					read_wikilink = (s$15, i$9) => {
						let $1;
						$1 = read_wikilink_span(s$15, i$9);
						let name$26 = nth($1, 0),
							ni = nth($1, 1);
						return [new Table().set("type", "ident").set("value", name$26), ni];
					};
					let col_start_3f;
					col_start_3f = (s$16, j$2) => {
						let $1, $2, $3, $4;
						return ($2 =
							($1 = string_byte(s$16, number(j$2) + 1)) !== undefined &&
							$1 !== false
								? !(
										string_find_first(
											s$16,
											"^[%s%+%-%*/%%%(%)%$%.%[]",
											number(j$2) + 1,
										) !== undefined
									)
								: $1) !== undefined && $2 !== false
							? !(
									($3 = digit_3f(string_byte(s$16, number(j$2) - 1))) !==
										undefined &&
									$3 !== false &&
									($4 = digit_3f(string_byte(s$16, number(j$2) + 1))) !==
										undefined &&
									$4 !== false
								)
							: $2;
					};
					let glued_3f;
					glued_3f = (s$17, j$3) => {
						let $1;
						return ($1 = alnum_3f(string_byte(s$17, number(j$3) - 1))) !==
							undefined && $1 !== false
							? alnum_3f(string_byte(s$17, number(j$3) + 1))
							: $1;
					};
					let read_wordish;
					read_wordish = (s$18, i$10) => {
						let $1, $2, $3, $4;
						let j$4 = i$10;
						let dot;
						let text$10;
						let ps = i$10;
						let more$1 = true;
						while (more$1) {
							$1 = string_find(s$18, "^%P*", j$4);
							let _$17 = nth($1, 0),
								e$3 = nth($1, 1);
							j$4 = number(e$3) + 1;
							let b$7 = string_byte(s$18, j$4);
							if (b$7 === 46) {
								if (!(
									($2 = col_start_3f(s$18, j$4)) !== undefined && $2 !== false
								)) {
									j$4 = number(j$4) + 1;
								} else {
									if (dot !== undefined && dot !== false) {
										more$1 = false;
									} else {
										dot = j$4;
										j$4 = number(j$4) + 1;
									}
								}
							} else {
								if (b$7 === 45) {
									if (
										(dot !== undefined && dot !== false) ||
										(($3 = glued_3f(s$18, j$4)) !== undefined && $3 !== false)
									) {
										j$4 = number(j$4) + 1;
									} else {
										more$1 = false;
									}
								} else {
									if (b$7 === 91 && string_byte(s$18, number(j$4) + 1) === 91) {
										$4 = read_wikilink_span(s$18, j$4);
										let name$27 = nth($4, 0),
											nj = nth($4, 1);
										text$10 =
											text(
												text$10 !== undefined && text$10 !== false
													? text$10
													: "",
											) +
											string_sub(s$18, ps, number(j$4) - 1) +
											text(name$27);
										j$4 = nj;
										ps = nj;
									} else {
										if (
											!(b$7 !== undefined) ||
											b$7 === 40 ||
											b$7 === 41 ||
											b$7 === 36 ||
											b$7 === 91 ||
											b$7 === 93 ||
											b$7 === 43 ||
											b$7 === 42 ||
											b$7 === 47 ||
											b$7 === 37
										) {
											more$1 = false;
										} else {
											j$4 = number(j$4) + 1;
										}
									}
								}
							}
						}
						let k$6 = number(j$4) - 1;
						while (true) {
							let _42_;
							{
								let c$3 = string_byte(s$18, k$6);
								_42_ =
									c$3 !== undefined && c$3 !== false
										? c$3 === 32 || (le(9, c$3) && le(c$3, 13))
										: c$3;
							}
							if (!(_42_ !== undefined && _42_ !== false)) {
								break;
							}
							k$6 = k$6 - 1;
						}
						let word;
						if (text$10 !== undefined && text$10 !== false) {
							word = first(
								trim$3(text(text$10) + string_sub(s$18, ps, number(j$4) - 1)),
							);
						} else {
							word = string_sub(s$18, i$10, k$6);
						}
						if (dot !== undefined && dot !== false) {
							let dp = string_find_first(word, ".", 1, true);
							let tbl$1 = first(trim$3(string_sub(word, 1, number(dp) - 1)));
							let col$1 = first(trim$3(string_sub(word, number(dp) + 1)));
							if (tbl$1 === "" || col$1 === "") {
								error(
									"lexer: malformed table.col near position " + tostring(i$10),
								);
							}
							return [
								new Table()
									.set("type", "dotref")
									.set("table", tbl$1)
									.set("col", col$1),
								j$4,
							];
						} else {
							if (word === "") {
								error("lexer: empty identifier at position " + tostring(i$10));
							}
							return [new Table().set("type", "ident").set("value", word), j$4];
						}
					};
					let postfix_ok_3f;
					postfix_ok_3f = (tokens$11) => {
						let t$2 = index(tokens$11, length(tokens$11));
						return t$2 !== undefined && t$2 !== false
							? field(t$2, "type") === "ident" ||
									field(t$2, "type") === "rparen" ||
									field(t$2, "type") === "varref" ||
									field(t$2, "type") === "num" ||
									field(t$2, "type") === "dotref"
							: t$2;
					};
					let read_token;
					read_token = (s$19, i$11, tokens$12) => {
						let $1, $2, $3;
						$1 = string_byte(s$19, i$11, number(i$11) + 1);
						let b$8 = nth($1, 0),
							n$7 = nth($1, 1);
						if (b$8 === 40) {
							return [new Table().set("type", "lparen"), number(i$11) + 1];
						} else {
							if (b$8 === 41) {
								return [new Table().set("type", "rparen"), number(i$11) + 1];
							} else {
								if (b$8 === 36) {
									return read_varref(s$19, i$11);
								} else {
									if (b$8 === 91 && n$7 === 91) {
										return read_wikilink(s$19, i$11);
									} else {
										if (
											(le(48, b$8) && le(b$8, 57)) ||
											(b$8 === 46 &&
												n$7 !== undefined &&
												n$7 !== false &&
												le(48, n$7) &&
												le(n$7, 57))
										) {
											return read_number(s$19, i$11);
										} else {
											if (b$8 === 42 && n$7 === 42) {
												return [
													new Table().set("type", "op").set("value", "**"),
													number(i$11) + 2,
												];
											} else {
												if (
													b$8 === 43 &&
													n$7 === 43 &&
													($2 = postfix_ok_3f(tokens$12)) !== undefined &&
													$2 !== false
												) {
													return [
														new Table().set("type", "op").set("value", "++"),
														number(i$11) + 2,
													];
												} else {
													if (
														b$8 === 45 &&
														n$7 === 45 &&
														($3 = postfix_ok_3f(tokens$12)) !== undefined &&
														$3 !== false
													) {
														return [
															new Table().set("type", "op").set("value", "--"),
															number(i$11) + 2,
														];
													} else {
														if (
															b$8 === 43 ||
															b$8 === 45 ||
															b$8 === 42 ||
															b$8 === 47 ||
															b$8 === 37
														) {
															return [
																new Table()
																	.set("type", "op")
																	.set("value", string_sub(s$19, i$11, i$11)),
																number(i$11) + 1,
															];
														} else {
															return read_wordish(s$19, i$11);
														}
													}
												}
											}
										}
									}
								}
							}
						}
					};
					let lex$1;
					lex$1 = (s$20) => {
						let $1;
						if (type(s$20) !== "string") {
							error("lexer: expected a string");
						}
						let tokens$13 = new Table();
						let len = length(s$20);
						let i$12 = skip_ws(s$20, 1);
						while (le(i$12, len)) {
							$1 = read_token(s$20, i$12, tokens$13);
							let tok$4 = nth($1, 0),
								ni$1 = nth($1, 1);
							table_insert(tokens$13, tok$4);
							i$12 = skip_ws(s$20, ni$1);
						}
						return tokens$13;
					};
					return new Table().set("lex", lex$1);
				});
				const require$eval = once(() => {
					let config$3 = require$config();
					let parser$1 = require$parser();
					let _local_129_ = require$wikitable();
					let scrape_number = field(_local_129_, "scrape-number");
					let longer_first_3f;
					longer_first_3f = (a$2, b$9) => {
						let la = length(a$2);
						let lb = length(b$9);
						return la > lb || (la === lb && lt(a$2, b$9));
					};
					let expr_memos = setmetatable(
						new Table(),
						new Table().set("__mode", "k"),
					);
					let extract_number;
					extract_number = (v$5) => {
						if (type(v$5) === "number") {
							return v$5;
						} else {
							let lower$1 = string_lower(self(v$5));
							if (
								lower$1 === "n/a" ||
								lower$1 === "na" ||
								lower$1 === "-" ||
								lower$1 === ""
							) {
								return 0;
							} else {
								return scrape_number(v$5);
							}
						}
					};
					let unresolved;
					unresolved = (name$28) => {
						return error("unresolved identifier '" + text(name$28) + "'");
					};
					let eval_node;
					let eval_formula;
					eval_formula = (ctx$10, name$29) => {
						let $1, $2;
						let stack$6 = field(ctx$10, "ident-stack");
						if (($1 = index(stack$6, name$29)) !== undefined && $1 !== false) {
							error("eval: cyclic formula '" + text(name$29) + "'");
						}
						let ast$10 = field(parser$1, "parse-var")(
							name$29,
							field(ctx$10, "formula-env"),
							field(ctx$10, "parse-cache"),
							new Table(),
						);
						setIndex(stack$6, name$29, true);
						$2 = pcall(eval_node, ctx$10, ast$10);
						let ok$2 = nth($2, 0),
							res$1 = nth($2, 1);
						setIndex(stack$6, name$29, undefined);
						if (ok$2 !== undefined && ok$2 !== false) {
							return res$1;
						} else {
							return error(res$1, 0);
						}
					};
					let cell_formula_name;
					cell_formula_name = (v$6) => {
						if (
							type(v$6) === "string" &&
							string_find_first(self(v$6), "$", 1, true) !== undefined
						) {
							let s$21 = v$6;
							if (string_find_first(self(v$6), "<ref", 1, true) !== undefined) {
								s$21 = string_gsub_first(self(v$6), "<ref[^>]*>.-</ref>", "");
								s$21 = string_gsub_first(self(s$21), "<ref[^>]*/>", "");
							}
							return string_match(self(s$21), "%$([A-Za-z][%w%-]*)%$");
						} else {
							return undefined;
						}
					};
					let with_row_21;
					with_row_21 = (ctx$11, row$4, f$1, a$3, b$10, c$4) => {
						let $1;
						let saved = field(ctx$11, "row");
						setIndex(ctx$11, "row", row$4);
						$1 = pcall(f$1, a$3, b$10, c$4);
						let ok$3 = nth($1, 0),
							res$2 = nth($1, 1);
						setIndex(ctx$11, "row", saved);
						if (ok$3 !== undefined && ok$3 !== false) {
							return res$2;
						} else {
							return error(res$2, 0);
						}
					};
					let resolve_cell_value;
					resolve_cell_value = (ctx$12, v$7, label) => {
						let $1;
						let or_137_ = extract_number(v$7);
						if (!(or_137_ !== undefined && or_137_ !== false)) {
							let name$30 = first(cell_formula_name(v$7));
							if (!(name$30 !== undefined && name$30 !== false)) {
								or_137_ = error(
									"eval: not a number for '" + text(label) + "': " + text(v$7),
								);
							} else {
								if (
									($1 = index(field(ctx$12, "formula-env"), name$30)) !==
										undefined &&
									$1 !== false
								) {
									or_137_ = eval_formula(ctx$12, name$30);
								} else {
									or_137_ = undefined;
								}
							}
						}
						return or_137_;
					};
					let row_field;
					row_field = (row$5, name$31, rof_3f) => {
						if (rof_3f !== undefined && rof_3f !== false) {
							let rv$1 = index(row$5, text(name$31) + "_ROF");
							if (rv$1 !== undefined) {
								return rv$1;
							} else {
								return index(row$5, name$31);
							}
						} else {
							return index(row$5, name$31);
						}
					};
					let row_lookup;
					row_lookup = (ctx$13, name$32) => {
						let row$6 = field(ctx$13, "row");
						let rof_3f$1 = field(ctx$13, "rof?");
						let direct = row_field(row$6, name$32, rof_3f$1);
						let v$8;
						if (direct !== undefined) {
							v$8 = direct;
						} else {
							if (string_find_first(self(name$32), "%s") !== undefined) {
								v$8 = row_field(
									row$6,
									string_gsub_first(self(name$32), "%s+", ""),
									rof_3f$1,
								);
							} else {
								v$8 = undefined;
							}
						}
						if (v$8 === undefined) {
							if (name$32 === "Level") {
								return field(ctx$13, "level");
							} else {
								return undefined;
							}
						} else {
							if (type(v$8) === "number") {
								return v$8;
							} else {
								return resolve_cell_value(ctx$13, v$8, name$32);
							}
						}
					};
					let cache_get;
					cache_get = (cache, level$1, branch) => {
						let $1;
						if (cache !== undefined && cache !== false) {
							if (branch !== undefined && branch !== false && branch !== "") {
								return ($1 = index(cache, tostring(level$1) + text(branch))) !==
									undefined && $1 !== false
									? $1
									: index(cache, level$1);
							} else {
								return index(cache, level$1);
							}
						} else {
							return undefined;
						}
					};
					let table_lookup;
					table_lookup = (ctx$14, tname, col$2) => {
						let $1;
						let tc = field(ctx$14, "table-cache");
						let entry =
							($1 = index(tc, tname)) !== undefined && $1 !== false
								? $1
								: index(tc, string_gsub_first(self(tname), "%s+", ""));
						let row$7 = cache_get(
							entry,
							field(ctx$14, "level"),
							field(ctx$14, "branch"),
						);
						if (row$7 !== undefined && row$7 !== false) {
							return with_row_21(ctx$14, row$7, row_lookup, ctx$14, col$2);
						} else {
							return undefined;
						}
					};
					let array_index;
					array_index = (level$2, branch$1, schema$2) => {
						let $1, $2;
						let lvl$1 = tonumber(level$2) ?? 0;
						if (!(schema$2 !== undefined && schema$2 !== false)) {
							if (lvl$1 >= 0) {
								return lvl$1 + 1;
							} else {
								return undefined;
							}
						} else {
							let trunk$1 =
								($1 = index(schema$2, 1)) !== undefined && $1 !== false
									? $1
									: "N";
							let target;
							if (
								branch$1 !== undefined &&
								branch$1 !== false &&
								branch$1 !== ""
							) {
								target = branch$1;
							} else {
								target = trunk$1;
							}
							let found$1;
							let trunk_lvl = 0;
							let branch_lvls = new Table();
							for (
								let i$13 = 1, $list = ipairs(schema$2), letter$1;
								(letter$1 = $list[i$13]) !== undefined;
								i$13++
							) {
								if (found$1 !== undefined && found$1 !== false) {
									break;
								}
								if (letter$1 === trunk$1) {
									if (target === trunk$1 && trunk_lvl === lvl$1) {
										found$1 = i$13;
									}
									trunk_lvl = trunk_lvl + 1;
								} else {
									if (!(
										($2 = index(branch_lvls, letter$1)) !== undefined &&
										$2 !== false
									)) {
										setIndex(branch_lvls, letter$1, trunk_lvl);
									}
									if (
										target === letter$1 &&
										index(branch_lvls, letter$1) === lvl$1
									) {
										found$1 = i$13;
									}
									setIndex(
										branch_lvls,
										letter$1,
										number(index(branch_lvls, letter$1)) + 1,
									);
								}
							}
							return found$1;
						}
					};
					let sum_series;
					sum_series = (costs, level$3, branch$2, schema$3) => {
						let $1, $2, $3;
						let lvl$2 = tonumber(level$3) ?? 0;
						if (!(schema$3 !== undefined && schema$3 !== false)) {
							let cs =
								costs !== undefined && costs !== false ? costs : new Table();
							let total$1 = 0;
							let i$14 = 1;
							while (index(cs, i$14) !== undefined && i$14 - 1 <= lvl$2) {
								total$1 = total$1 + number(index(cs, i$14));
								i$14 = i$14 + 1;
							}
							return total$1;
						} else {
							let trunk$2 =
								($1 = index(schema$3, 1)) !== undefined && $1 !== false
									? $1
									: "N";
							let target$1;
							if (
								branch$2 !== undefined &&
								branch$2 !== false &&
								branch$2 !== ""
							) {
								target$1 = branch$2;
							} else {
								target$1 = trunk$2;
							}
							let total$2 = 0;
							let trunk_lvl$1 = 0;
							let branch_lvls$1 = new Table();
							for (
								let i$15 = 1, $list = ipairs(schema$3), letter$2;
								(letter$2 = $list[i$15]) !== undefined;
								i$15++
							) {
								let cost =
									($2 = index(costs, i$15)) !== undefined && $2 !== false
										? $2
										: 0;
								if (letter$2 === trunk$2) {
									if (target$1 === trunk$2) {
										if (trunk_lvl$1 <= lvl$2) {
											total$2 = total$2 + number(cost);
										}
									} else {
										total$2 = total$2 + number(cost);
									}
									trunk_lvl$1 = trunk_lvl$1 + 1;
								} else {
									if (!(
										($3 = index(branch_lvls$1, letter$2)) !== undefined &&
										$3 !== false
									)) {
										setIndex(branch_lvls$1, letter$2, trunk_lvl$1);
									}
									if (
										target$1 === letter$2 &&
										le(index(branch_lvls$1, letter$2), lvl$2)
									) {
										total$2 = total$2 + number(cost);
									}
									setIndex(
										branch_lvls$1,
										letter$2,
										number(index(branch_lvls$1, letter$2)) + 1,
									);
								}
							}
							return total$2;
						}
					};
					let expr_bindings;
					expr_bindings = (ctx$15, s$22) => {
						let b$11 = new Table();
						for (const [k$7, v$9] of pairs(field(ctx$15, "row"))) {
							if (v$9 === undefined) continue;
							if (
								type(v$9) === "number" &&
								string_find_first(self(s$22), k$7, 1, true) !== undefined
							) {
								setIndex(b$11, k$7, v$9);
							}
						}
						if (string_find_first(self(s$22), "Level", 1, true) !== undefined) {
							setIndex(b$11, "Level", field(ctx$15, "level"));
						}
						return b$11;
					};
					let ident_byte_3f;
					ident_byte_3f = (c$5) => {
						return c$5 !== undefined && c$5 !== false
							? (le(48, c$5) && le(c$5, 57)) ||
									(le(65, c$5) && le(c$5, 90)) ||
									(le(97, c$5) && le(c$5, 122)) ||
									c$5 === 95
							: c$5;
					};
					let mid_multiword_3f;
					mid_multiword_3f = (s$23, a$4) => {
						let $1;
						let i$16 = number(a$4) - 1;
						while (i$16 > 0 && string_byte(self(s$23), i$16) === 32) {
							i$16 = i$16 - 1;
						}
						let and_165_ = i$16 > 0;
						if (and_165_ !== undefined && and_165_ !== false) {
							let c$6 = string_byte(self(s$23), i$16);
							and_165_ =
								($1 = ident_byte_3f(c$6)) !== undefined && $1 !== false
									? $1
									: c$6 === 93;
						}
						return and_165_;
					};
					let num_strs = new Table();
					let num_str;
					num_str = (n$8) => {
						if (n$8 !== 0 && n$8 === n$8) {
							let or_167_ = index(num_strs, n$8);
							if (!(or_167_ !== undefined && or_167_ !== false)) {
								let str$4 = tostring(n$8);
								setIndex(num_strs, n$8, str$4);
								or_167_ = str$4;
							}
							return or_167_;
						} else {
							return tostring(n$8);
						}
					};
					let materialize_ident;
					materialize_ident = (s$24, name$33, val) => {
						let $1, $2, $3;
						let nl$2 = length(name$33);
						let a$5 = string_find_first(self(s$24), name$33, 1, true);
						if (!(a$5 !== undefined)) {
							return s$24;
						} else {
							let v$10 = num_str(val);
							let out$9;
							let from$2 = 1;
							while (a$5 !== undefined) {
								{
									let prev = string_byte(self(s$24), number(a$5) - 1);
									let nxt = string_byte(self(s$24), number(a$5) + nl$2);
									if (
										prev !== 46 &&
										!(
											($1 = ident_byte_3f(prev)) !== undefined && $1 !== false
										) &&
										(prev !== 32 ||
											!(
												($2 = mid_multiword_3f(s$24, a$5)) !== undefined &&
												$2 !== false
											)) &&
										!(($3 = ident_byte_3f(nxt)) !== undefined && $3 !== false)
									) {
										out$9 =
											text(
												out$9 !== undefined && out$9 !== false ? out$9 : "",
											) +
											string_sub(self(s$24), from$2, number(a$5) - 1) +
											text(v$10);
										from$2 = number(a$5) + nl$2;
									}
								}
								a$5 = string_find_first(
									self(s$24),
									name$33,
									number(a$5) + nl$2,
									true,
								);
							}
							if (out$9 !== undefined && out$9 !== false) {
								return text(out$9) + string_sub(self(s$24), from$2);
							} else {
								return s$24;
							}
						}
					};
					let materialize_expr;
					materialize_expr = (source, bindings) => {
						let $1;
						let s$25 = source !== undefined && source !== false ? source : "";
						if (bindings !== undefined && bindings !== false) {
							$1 = next(bindings);
							let k$8 = nth($1, 0),
								v$11 = nth($1, 1);
							if (first(next(bindings, k$8)) === undefined) {
								if (type(v$11) === "number") {
									s$25 = materialize_ident(s$25, k$8, v$11);
								}
							} else {
								let names = new Table();
								for (const [k0, v0] of pairs(bindings)) {
									if (v0 === undefined) continue;
									if (
										type(v0) === "number" &&
										string_find_first(self(s$25), k0, 1, true) !== undefined
									) {
										table_insert(names, k0);
									}
								}
								table_sort(names, longer_first_3f);
								for (
									let _$18 = 1, $list = ipairs(names), name$34;
									(name$34 = $list[_$18]) !== undefined;
									_$18++
								) {
									s$25 = materialize_ident(
										s$25,
										name$34,
										index(bindings, name$34),
									);
								}
							}
						}
						return s$25;
					};
					let remote_cell_number;
					remote_cell_number = (ctx$16, row$8, v$12) => {
						let $1, $2;
						if (type(v$12) === "number") {
							return v$12;
						} else {
							let fname = first(cell_formula_name(v$12));
							if (fname !== undefined && fname !== false) {
								let saved$1 = field(ctx$16, "row");
								setIndex(ctx$16, "row", row$8);
								$1 = pcall(eval_formula, ctx$16, fname);
								let ok$4 = nth($1, 0),
									res$3 = nth($1, 1);
								setIndex(ctx$16, "row", saved$1);
								return ($2 =
									ok$4 !== undefined && ok$4 !== false
										? type(res$3) === "number"
										: ok$4) !== undefined && $2 !== false
									? res$3
									: $2;
							} else {
								return extract_number(v$12);
							}
						}
					};
					let materialize_dotrefs;
					materialize_dotrefs = (source$1, ctx$17) => {
						let $1, $2;
						let s$26 = tostring(
							source$1 !== undefined && source$1 !== false ? source$1 : "",
						);
						{
							let tc$1 = field(ctx$17, "table-cache");
							let keys = new Table();
							let vals = new Table();
							if (tc$1 !== undefined && tc$1 !== false) {
								for (const [tname$1, levels] of pairs(tc$1)) {
									if (levels === undefined) continue;
									if (
										type(tname$1) === "string" &&
										type(levels) === "table" &&
										string_find_first(s$26, tname$1, 1, true) !== undefined &&
										string_find_first(s$26, text(tname$1) + ".", 1, true) !==
											undefined
									) {
										let row$9 = cache_get(
											levels,
											field(ctx$17, "level"),
											field(ctx$17, "branch"),
										);
										if (row$9 !== undefined && row$9 !== false) {
											for (const [col$3, _$19] of pairs(row$9)) {
												if (_$19 === undefined) continue;
												if (
													type(col$3) === "string" &&
													string_find_first(s$26, col$3, 1, true) !==
														undefined &&
													!(
														($1 = first(string_match(self(col$3), "_ROF$"))) !==
															undefined && $1 !== false
													)
												) {
													let key$4 = text(tname$1) + "." + text(col$3);
													if (
														index(vals, key$4) === undefined &&
														string_find_first(s$26, key$4, 1, true) !==
															undefined
													) {
														let n$9 = remote_cell_number(
															ctx$17,
															row$9,
															row_field(row$9, col$3, field(ctx$17, "rof?")),
														);
														setIndex(
															vals,
															key$4,
															n$9 !== undefined && n$9 !== false ? n$9 : false,
														);
														if (n$9 !== undefined && n$9 !== false) {
															table_insert(keys, key$4);
														}
													}
												}
											}
										}
									}
								}
							}
							table_sort(keys, longer_first_3f);
							for (
								let _$20 = 1, $list = ipairs(keys), key$5;
								(key$5 = $list[_$20]) !== undefined;
								_$20++
							) {
								let vs = tostring(index(vals, key$5));
								let vlen = length(vs);
								let from$3 = 1;
								let done$2 = false;
								while (!done$2) {
									$2 = string_find(s$26, key$5, from$3, true);
									let a$6 = nth($2, 0),
										b$12 = nth($2, 1);
									if (a$6 !== undefined) {
										s$26 =
											string_sub(s$26, 1, number(a$6) - 1) +
											vs +
											string_sub(s$26, number(b$12) + 1);
										from$3 = number(a$6) + vlen;
									} else {
										done$2 = true;
									}
								}
							}
						}
						return s$26;
					};
					let parser_expr;
					parser_expr = (frame$4, expr) => {
						let memo;
						let or_186_ = index(expr_memos, frame$4);
						if (!(or_186_ !== undefined && or_186_ !== false)) {
							let m = new Table();
							setIndex(expr_memos, frame$4, m);
							or_186_ = m;
						}
						memo = or_186_;
						let hit = index(memo, expr);
						if (hit !== undefined) {
							return hit;
						} else {
							let out$10 = first(
								method(
									frame$4,
									"callParserFunction",
									new Table()
										.set("name", "#expr")
										.set("args", listOf([undefined, expr])),
								),
							);
							let res$4 = listOf([undefined, out$10, tonumber(out$10)]);
							setIndex(memo, expr, res$4);
							return res$4;
						}
					};
					let alpha_byte_3f;
					alpha_byte_3f = (c$7) => {
						return c$7 !== undefined && c$7 !== false
							? (le(65, c$7) && le(c$7, 90)) || (le(97, c$7) && le(c$7, 122))
							: c$7;
					};
					let has_table_col_3f;
					has_table_col_3f = (expr$1) => {
						let $1;
						let a$7 = string_find_first(self(expr$1), ".", 1, true);
						let found$2 = false;
						while (
							a$7 !== undefined &&
							!(found$2 !== undefined && found$2 !== false)
						) {
							found$2 =
								($1 = alpha_byte_3f(
									string_byte(self(expr$1), number(a$7) - 1),
								)) !== undefined && $1 !== false
									? ident_byte_3f(string_byte(self(expr$1), number(a$7) + 1))
									: $1;
							a$7 = string_find_first(self(expr$1), ".", number(a$7) + 1, true);
						}
						return found$2;
					};
					let materialize_dollars;
					materialize_dollars = (source$2, ctx$18) => {
						if (
							!(string_find_first(self(source$2), "$", 1, true) !== undefined)
						) {
							return source$2;
						} else {
							let _189_;
							_189_ = (name$35) => {
								let n$10 = eval_formula(ctx$18, name$35);
								if (type(n$10) !== "number") {
									error(
										"eval: $" + text(name$35) + "$ in #expr is not a number",
									);
								}
								return tostring(n$10);
							};
							return string_gsub_first(self(source$2), "%$([^%$]+)%$", _189_);
						}
					};
					let materialize_expr_body;
					materialize_expr_body = (source$3, ctx$19) => {
						let $1;
						let src = materialize_dollars(
							tostring(
								source$3 !== undefined && source$3 !== false ? source$3 : "",
							),
							ctx$19,
						);
						let expr0;
						if (($1 = has_table_col_3f(src)) !== undefined && $1 !== false) {
							expr0 = materialize_dotrefs(src, ctx$19);
						} else {
							expr0 = src;
						}
						let b$13 = expr_bindings(ctx$19, expr0);
						return materialize_expr(expr0, b$13);
					};
					let expand_inline_expr;
					expand_inline_expr = (text$11, ctx$20) => {
						let _193_;
						_193_ = (body$7) => {
							let $1, $2;
							$1 = pcall(materialize_expr_body, body$7, ctx$20);
							let ok$5 = nth($1, 0),
								expr$2 = nth($1, 1);
							return index(
								parser_expr(
									field(ctx$20, "frame"),
									($2 =
										ok$5 !== undefined && ok$5 !== false ? expr$2 : ok$5) !==
										undefined && $2 !== false
										? $2
										: body$7,
								),
								1,
							);
						};
						return string_gsub_first(self(text$11), "{{#expr:(.-)}}", _193_);
					};
					let eval_mw_expr_node;
					eval_mw_expr_node = (source$4, ctx$21) => {
						let expr$3 = materialize_expr_body(source$4, ctx$21);
						let _let_194_ = parser_expr(field(ctx$21, "frame"), expr$3);
						let out$11 = index(_let_194_, 1);
						let n$11 = index(_let_194_, 2);
						if (n$11 === undefined) {
							error(
								"eval: #expr " +
									text(expr$3) +
									": " +
									string_gsub_first(self(out$11), "<[^>]*>", ""),
							);
						}
						return n$11;
					};
					let substitute_row_keys;
					substitute_row_keys = (text$12, row$10, level$4) => {
						let $1;
						let s$27 = tostring(
							text$12 !== undefined && text$12 !== false ? text$12 : "",
						);
						let keys$1 = new Table();
						for (const [k$9, v$13] of pairs(
							row$10 !== undefined && row$10 !== false ? row$10 : new Table(),
						)) {
							if (v$13 === undefined) continue;
							if (type(v$13) === "number") {
								table_insert(keys$1, k$9);
							}
						}
						table_sort(keys$1, longer_first_3f);
						if (
							level$4 !== undefined &&
							level$4 !== false &&
							field(row$10, "Level") === undefined
						) {
							s$27 = string_gsub_first(s$27, "Level", tostring(level$4));
						}
						for (
							let _$21 = 1, $list = ipairs(keys$1), k$10;
							(k$10 = $list[_$21]) !== undefined;
							_$21++
						) {
							if (string_find_first(s$27, k$10, 1, true) !== undefined) {
								let pat = string_gsub_first(self(k$10), "([^%w])", "%%%1");
								s$27 = string_gsub_first(
									s$27,
									pat,
									tostring(index(row$10, k$10)),
								);
							}
						}
						if (
							level$4 !== undefined &&
							level$4 !== false &&
							string_find_first(s$27, "Level", 1, true) !== undefined
						) {
							s$27 = string_gsub_first(
								s$27,
								"Level",
								tostring(
									($1 = field(row$10, "Level")) !== undefined && $1 !== false
										? $1
										: level$4,
								),
							);
						}
						return s$27;
					};
					let eval_wikitext;
					eval_wikitext = (raw$18, ctx$22) => {
						let expanded$1 = expand_inline_expr(raw$18, ctx$22);
						let subbed = substitute_row_keys(
							expanded$1,
							field(ctx$22, "row"),
							field(ctx$22, "level"),
						);
						let done$3 = first(
							method(field(ctx$22, "frame"), "preprocess", subbed),
						);
						return tonumber(done$3) ?? done$3;
					};
					let eval_at_level;
					eval_at_level = (ctx$23, lvl$3, ast$11) => {
						let $1;
						let saved_level = field(ctx$23, "level");
						let row$11 = field(ctx$23, "row");
						let saved_rl = field(row$11, "Level");
						setIndex(ctx$23, "level", lvl$3);
						setIndex(row$11, "Level", lvl$3);
						$1 = pcall(eval_node, ctx$23, ast$11);
						let ok$6 = nth($1, 0),
							res$5 = nth($1, 1);
						setIndex(ctx$23, "level", saved_level);
						setIndex(row$11, "Level", saved_rl);
						if (ok$6 !== undefined && ok$6 !== false) {
							return res$5;
						} else {
							return error(res$5, 0);
						}
					};
					let sum_formula_series;
					sum_formula_series = (ctx$24, name$36) => {
						let ast$12 = field(parser$1, "parse-var")(
							name$36,
							field(ctx$24, "formula-env"),
							field(ctx$24, "parse-cache"),
							new Table(),
						);
						let total$3 = 0;
						for (
							let i$17 = 0, $end = number(field(ctx$24, "level"));
							i$17 <= $end;
							i$17 += 1
						) {
							let n$12 = eval_at_level(ctx$24, i$17, ast$12);
							if (type(n$12) !== "number") {
								error(
									"eval: $" +
										text(name$36) +
										"$ at level " +
										tostring(i$17) +
										" is not a number: " +
										tostring(n$12),
								);
							}
							total$3 = total$3 + number(n$12);
						}
						return total$3;
					};
					let sum_total;
					sum_total = (ctx$25, name$37) => {
						let $1, $2;
						let series = index(field(ctx$25, "series"), name$37);
						if (!(series !== undefined && series !== false)) {
							let key$6 = field(config$3, "get-var-key")(
								field(ctx$25, "vars"),
								field(ctx$25, "prefix"),
								"",
								name$37,
							);
							let raw$19 =
								($1 = index(field(ctx$25, "vars"), key$6)) !== undefined &&
								$1 !== false
									? $1
									: "";
							if (
								($2 = field(config$3, "is-numeric-array-body")(raw$19)) !==
									undefined &&
								$2 !== false
							) {
								series = field(config$3, "parse-number-list")(raw$19);
							} else {
								if (string_find_first(self(raw$19), "%S") !== undefined) {
									series = string_sub(self(key$6), 2, -2);
								} else {
									series = error(
										"eval: $FNC-TOTAL-" +
											text(name$37) +
											"$ has no numeric series or formula at " +
											text(key$6),
									);
								}
							}
							setIndex(field(ctx$25, "series"), name$37, series);
						}
						if (type(series) === "table") {
							return sum_series(
								series,
								field(ctx$25, "level"),
								field(ctx$25, "branch"),
								field(ctx$25, "schema"),
							);
						} else {
							return sum_formula_series(ctx$25, series);
						}
					};
					let binop;
					binop = (op$4, lv, rv$2) => {
						if (op$4 === "+") {
							return number(lv) + number(rv$2);
						} else {
							if (op$4 === "-") {
								return number(lv) - number(rv$2);
							} else {
								if (op$4 === "*") {
									return number(lv) * number(rv$2);
								} else {
									if (op$4 === "/") {
										if (rv$2 === 0) {
											return error("eval: division by zero");
										} else {
											return number(lv) / number(rv$2);
										}
									} else {
										if (op$4 === "%") {
											if (rv$2 === 0) {
												return error("eval: modulo by zero");
											} else {
												return mod(number(lv), number(rv$2));
											}
										} else {
											let _$22 = op$4;
											return error("eval: unknown binop " + tostring(op$4));
										}
									}
								}
							}
						}
					};
					let node_handlers = new Table();
					setIndex(node_handlers, "num", (_ctx, node) => {
						return index(node, 2);
					});
					setIndex(node_handlers, "ident", (ctx$26, node$1) => {
						let $1;
						return ($1 = row_lookup(ctx$26, index(node$1, 2))) !== undefined &&
							$1 !== false
							? $1
							: unresolved(index(node$1, 2));
					});
					setIndex(node_handlers, "soft-ident", (ctx$27, node$2) => {
						let $1;
						return ($1 = row_lookup(ctx$27, index(node$2, 2))) !== undefined &&
							$1 !== false
							? $1
							: index(node$2, 2);
					});
					setIndex(node_handlers, "dotref", (ctx$28, node$3) => {
						let v$14 = table_lookup(ctx$28, index(node$3, 2), index(node$3, 3));
						if (v$14 === undefined) {
							return error(
								"eval: unresolved table lookup '" +
									text(index(node$3, 2)) +
									"." +
									text(index(node$3, 3)) +
									"'",
							);
						} else {
							return v$14;
						}
					});
					setIndex(node_handlers, "binop", (ctx$29, node$4) => {
						return binop(
							index(node$4, 2),
							first(eval_node(ctx$29, index(node$4, 3))),
							...results(eval_node(ctx$29, index(node$4, 4))),
						);
					});
					setIndex(node_handlers, "pow", (ctx$30, node$5) => {
						return pow(
							number(first(eval_node(ctx$30, index(node$5, 2)))),
							number(first(eval_node(ctx$30, index(node$5, 3)))),
						);
					});
					setIndex(node_handlers, "unop", (ctx$31, node$6) => {
						return -number(first(eval_node(ctx$31, index(node$6, 3))));
					});
					setIndex(node_handlers, "pin", (ctx$32, _209_) => {
						let $1, $2, $3;
						let _$23 = index(_209_, 1);
						let lvl$4 = index(_209_, 2);
						let br$1 = index(_209_, 3);
						let ast$13 = index(_209_, 4);
						let saved_level$1 = field(ctx$32, "level");
						let saved_branch = field(ctx$32, "branch");
						let names$1 = field(ctx$32, "branch-map");
						setIndex(ctx$32, "level", lvl$4);
						if (br$1 !== undefined && br$1 !== false) {
							setIndex(
								ctx$32,
								"branch",
								($2 =
									($1 = index(names$1, br$1)) !== undefined && $1 !== false
										? $1
										: index(
												names$1,
												string_gsub_first(self(br$1), "%s+", ""),
											)) !== undefined && $2 !== false
									? $2
									: br$1,
							);
						}
						$3 = pcall(eval_node, ctx$32, ast$13);
						let ok$7 = nth($3, 0),
							res$6 = nth($3, 1);
						setIndex(ctx$32, "level", saved_level$1);
						setIndex(ctx$32, "branch", saved_branch);
						if (ok$7 !== undefined && ok$7 !== false) {
							return res$6;
						} else {
							return error(res$6, 0);
						}
					});
					setIndex(node_handlers, "intrinsic", (ctx$33, node$7) => {
						let $1;
						let case_212_ = index(node$7, 2);
						if (case_212_ === "totalprice") {
							if (!(
								($1 = field(ctx$33, "costs")) !== undefined && $1 !== false
							)) {
								let key$7 = field(config$3, "get-var-key")(
									field(ctx$33, "vars"),
									field(ctx$33, "prefix"),
									"FNC-",
									"COST",
								);
								setIndex(
									ctx$33,
									"costs",
									field(
										config$3,
										"parse-number-list",
									)(index(field(ctx$33, "vars"), key$7)),
								);
							}
							return sum_series(
								field(ctx$33, "costs"),
								field(ctx$33, "level"),
								field(ctx$33, "branch"),
								field(ctx$33, "schema"),
							);
						} else {
							if (case_212_ === "total") {
								return sum_total(ctx$33, index(node$7, 3));
							} else {
								let _$24 = case_212_;
								return error(
									"eval: unknown intrinsic " + tostring(index(node$7, 2)),
								);
							}
						}
					});
					setIndex(node_handlers, "array", (ctx$34, _215_) => {
						let $1;
						let _$25 = index(_215_, 1);
						let elements = index(_215_, 2);
						return ($1 = index(
							elements,
							array_index(
								field(ctx$34, "level"),
								field(ctx$34, "branch"),
								field(ctx$34, "schema"),
							),
						)) !== undefined && $1 !== false
							? $1
							: error(
									"eval: array index out of range at level " +
										tostring(field(ctx$34, "level")),
								);
					});
					setIndex(node_handlers, "literal", (_ctx$1, node$8) => {
						return index(node$8, 2);
					});
					setIndex(node_handlers, "mw-expr", (ctx$35, node$9) => {
						return eval_mw_expr_node(index(node$9, 2), ctx$35);
					});
					setIndex(node_handlers, "wikitext", (ctx$36, node$10) => {
						return eval_wikitext(index(node$10, 2), ctx$36);
					});
					setIndex(node_handlers, "varref", (_ctx$2, node$11) => {
						return error(
							"eval: unspliced $VAR$ left in tree: $" +
								text(index(node$11, 2)) +
								"$ (config keys are not formula-evaluable)",
						);
					});
					let _216_;
					_216_ = (ctx$37, node$12) => {
						return index(node_handlers, index(node$12, 1))(ctx$37, node$12);
					};
					eval_node = _216_;
					return new Table()
						.set("eval-node", eval_node)
						.set("cache-get", cache_get)
						.set("sum-series", sum_series)
						.set("sum-total", sum_total)
						.set("expr-bindings", expr_bindings)
						.set("expand-inline-expr", expand_inline_expr);
				});
				const require$wikitable = once(() => {
					let byte$4 = string_byte;
					let find$3 = string_find;
					let lower$2 = string_lower;
					let sub$3 = string_sub;
					let ws$1 = new Table()
						.set(32, true)
						.set(9, true)
						.set(10, true)
						.set(11, true)
						.set(12, true)
						.set(13, true);
					let trim_span$1;
					trim_span$1 = (s$28, from$4, to$1) => {
						let $1, $2;
						let i$18 = from$4;
						let j$5 = to$1;
						while (
							le(i$18, j$5) &&
							($1 = index(ws$1, string_byte(s$28, i$18))) !== undefined &&
							$1 !== false
						) {
							i$18 = number(i$18) + 1;
						}
						while (
							le(i$18, j$5) &&
							($2 = index(ws$1, string_byte(s$28, j$5))) !== undefined &&
							$2 !== false
						) {
							j$5 = number(j$5) - 1;
						}
						return string_sub(s$28, i$18, j$5);
					};
					let trim$4;
					trim$4 = (s$29) => {
						let $1, $2;
						let str$5 = tostring(
							s$29 !== undefined && s$29 !== false ? s$29 : "",
						);
						if (
							(($1 = index(ws$1, string_byte(str$5, 1))) !== undefined &&
								$1 !== false) ||
							(($2 = index(ws$1, string_byte(str$5, -1))) !== undefined &&
								$2 !== false)
						) {
							return trim_span$1(str$5, 1, length(str$5));
						} else {
							return str$5;
						}
					};
					let parse_level_keys;
					parse_level_keys = (raw$20) => {
						let s$30 = string_gsub_first(
							tostring(raw$20 !== undefined && raw$20 !== false ? raw$20 : ""),
							"%s+",
							"",
						);
						if (string_find_first(s$30, "^%d+$") !== undefined) {
							return listOf([undefined, tonumber(s$30)]);
						} else {
							let keys$2 = new Table();
							let seen$1 = new Table();
							let add;
							add = (k$11) => {
								let $1;
								if (!(
									($1 = index(seen$1, k$11)) !== undefined && $1 !== false
								)) {
									setIndex(seen$1, k$11, true);
									return table_insert(keys$2, k$11);
								} else {
									return undefined;
								}
							};
							let add_part;
							add_part = (part$4) => {
								let $1, $2, $3;
								$1 = string_match(
									self(part$4),
									"^(%d+)(%a+)[^%d%a]+(%d+)(%a+)$",
								);
								let a$8 = nth($1, 0),
									la$1 = nth($1, 1),
									b$14 = nth($1, 2),
									lb$1 = nth($1, 3);
								if (
									a$8 !== undefined &&
									a$8 !== false &&
									string_upper(self(la$1)) === string_upper(self(lb$1))
								) {
									let L = string_upper(self(la$1));
									for (
										let n$13 = number(tonumber(a$8)),
											$end = number(tonumber(b$14));
										n$13 <= $end;
										n$13 += 1
									) {
										add(tostring(n$13) + L);
									}
									return undefined;
								} else {
									$2 = string_match(self(part$4), "^(%d+)(%a+)$");
									let n$14 = nth($2, 0),
										L$1 = nth($2, 1);
									if (n$14 !== undefined && n$14 !== false) {
										return add(text(n$14) + string_upper(self(L$1)));
									} else {
										$3 = string_match(self(part$4), "^(%d+)[^%d]+(%d+)$");
										let lo = nth($3, 0),
											hi = nth($3, 1);
										if (lo !== undefined && lo !== false) {
											for (
												let i$19 = number(tonumber(lo)),
													$end = number(tonumber(hi));
												i$19 <= $end;
												i$19 += 1
											) {
												add(i$19);
											}
											return undefined;
										} else {
											let num$1 = tonumber(part$4);
											if (num$1 !== undefined) {
												return add(num$1);
											} else {
												return undefined;
											}
										}
									}
								}
							};
							for (
								let $next = string_gmatch(s$30, "[^/]+"), $result, part$5;
								(part$5 = first(($result = $next()))) !== undefined;
							) {
								add_part(part$5);
							}
							return keys$2;
						}
					};
					let unwrap_wikilink;
					unwrap_wikilink = (inner$7) => {
						let $1, $2, $3;
						let name$38 = trim$4(
							($1 = first(string_match(self(inner$7), "^([^|]+)"))) !==
								undefined && $1 !== false
								? $1
								: inner$7,
						);
						let low = string_lower(self(name$38));
						if (
							(($2 = first(string_match(low, "^file:"))) !== undefined &&
								$2 !== false) ||
							(($3 = first(string_match(low, "^image:"))) !== undefined &&
								$3 !== false)
						) {
							return "";
						} else {
							return name$38;
						}
					};
					let split_attrs;
					split_attrs = (cell$2) => {
						let $1;
						if (string_find_first(cell$2, "=", 1, true) !== undefined) {
							$1 = string_match(
								self(cell$2),
								"^([^|%[{<]*=[^|%[{<]*|%s*)(.*)$",
							);
							let attrs$4 = nth($1, 0),
								value$3 = nth($1, 1);
							return [
								value$3 !== undefined && value$3 !== false ? value$3 : cell$2,
								attrs$4,
							];
						} else {
							return cell$2;
						}
					};
					let scrape_number$1;
					scrape_number$1 = (v$15) => {
						let $1;
						let or_109_ = tonumber(v$15);
						if (!(or_109_ !== undefined && or_109_ !== false)) {
							let text$13;
							if (string_find_first(v$15, "$", 1, true) !== undefined) {
								text$13 = string_gsub_first(self(v$15), "%$%a[^%$]*%$", "");
							} else {
								text$13 = v$15;
							}
							$1 = string_match(self(text$13), "(%a?)(%-?)(%d[%d,]*%.?%d*)");
							let letter$3 = nth($1, 0),
								sign = nth($1, 1),
								digits = nth($1, 2);
							if (digits !== undefined && digits !== false) {
								let plain = string_gsub_first(self(digits), ",", "");
								let n$15 = tonumber(plain);
								if (sign === "-" && letter$3 === "") {
									or_109_ = -number(n$15);
								} else {
									or_109_ = n$15;
								}
							} else {
								or_109_ = undefined;
							}
						}
						return or_109_;
					};
					let clean_header_text;
					clean_header_text = (cell$3) => {
						let h$2 = first(split_attrs(trim$4(cell$3)));
						if (string_find_first(h$2, "<", 1, true) !== undefined) {
							h$2 = string_gsub_first(self(h$2), "<ref[^>]*>.-</ref>", "");
							h$2 = string_gsub_first(self(h$2), "<ref[^>]*/>", "");
							h$2 = string_gsub_first(self(h$2), "<[^>]+>", "");
						}
						if (string_find_first(h$2, "[[", 1, true) !== undefined) {
							h$2 = string_gsub_first(
								self(h$2),
								"%[%[([^%]]+)%]%]",
								unwrap_wikilink,
							);
							h$2 = string_gsub_first(self(h$2), "%[%[", "");
						}
						if (string_find_first(h$2, "]]", 1, true) !== undefined) {
							h$2 = string_gsub_first(self(h$2), "%]%]", "");
						}
						if (string_find_first(h$2, "$", 1, true) !== undefined) {
							h$2 = string_gsub_first(self(h$2), "%$[^%$]+%$", "");
						}
						h$2 = trim$4(h$2);
						return h$2 !== "" && h$2;
					};
					let title_line_3f;
					title_line_3f = (t$3) => {
						return (
							string_byte(t$3, 1) === 33 &&
							string_find_first(string_lower(t$3), "colspan", 1, true)
						);
					};
					let split_row_cells;
					split_row_cells = (line$2) => {
						let cells$2 = new Table();
						let n$16 = length(line$2);
						let pos$15 = 2;
						let done$4 = false;
						while (!done$4) {
							let nx = string_find_first(line$2, "||", pos$15, true);
							let stop$1;
							if (nx !== undefined) {
								stop$1 = number(nx) - 1;
							} else {
								stop$1 = n$16;
							}
							table_insert(cells$2, trim_span$1(line$2, pos$15, stop$1));
							if (nx !== undefined) {
								pos$15 = number(nx) + 2;
							} else {
								done$4 = true;
							}
						}
						return cells$2;
					};
					let split_header_cells;
					split_header_cells = (line$3) => {
						return split_row_cells(string_gsub_first(self(line$3), "!!", "||"));
					};
					let detect_branch;
					detect_branch = (title$2, branch_map$1) => {
						let $1, $2;
						return ($2 =
							title$2 !== undefined && title$2 !== false
								? ($1 = index(branch_map$1, title$2)) !== undefined &&
									$1 !== false
									? $1
									: index(
											branch_map$1,
											string_gsub_first(self(title$2), "%s+", ""),
										)
								: title$2) !== undefined && $2 !== false
							? $2
							: "";
					};
					let parse_table;
					parse_table = (tbl_text) => {
						let $1, $2;
						let headers$1 = new Table();
						let header_cells = new Table();
						let rows = new Table();
						let line_cells$1 = new Table();
						let title_cell;
						let pending_cells;
						let flush_row;
						flush_row = () => {
							if (pending_cells !== undefined && pending_cells !== false) {
								table_insert(rows, pending_cells);
								pending_cells = undefined;
								return undefined;
							} else {
								return undefined;
							}
						};
						for (
							let $next = string_gmatch(self(tbl_text), "([^\x0a]*)\x0a?"),
								$result,
								line$4;
							(line$4 = first(($result = $next()))) !== undefined;
						) {
							let t$4;
							if (
								($1 = index(ws$1, string_byte(line$4, 1))) !== undefined &&
								$1 !== false
							) {
								t$4 = trim$4(line$4);
							} else {
								t$4 = line$4;
							}
							let b$15 = string_byte(t$4, 1);
							if (b$15 === 33) {
								if (($2 = title_line_3f(t$4)) !== undefined && $2 !== false) {
									title_cell = first(string_match(self(t$4), "%|%s*(.-)%s*$"));
								} else {
									for (
										let _$26 = 1,
											$list = ipairs(split_header_cells(t$4)),
											cell$4;
										(cell$4 = $list[_$26]) !== undefined;
										_$26++
									) {
										table_insert(header_cells, cell$4);
										table_insert(headers$1, clean_header_text(cell$4));
									}
								}
							} else {
								if (b$15 === 124) {
									let b2$1 = string_byte(t$4, 2);
									if (b2$1 === 45) {
										flush_row();
									} else {
										if (b2$1 === 125) {
											flush_row();
										} else {
											if (b2$1 !== 43) {
												let cells$3 = split_row_cells(t$4);
												table_insert(line_cells$1, cells$3);
												if (
													pending_cells !== undefined &&
													pending_cells !== false
												) {
													let merged = new Table();
													for (
														let _$27 = 1, $list = ipairs(pending_cells), c$8;
														(c$8 = $list[_$27]) !== undefined;
														_$27++
													) {
														table_insert(merged, c$8);
													}
													for (
														let _$28 = 1, $list = ipairs(cells$3), c$9;
														(c$9 = $list[_$28]) !== undefined;
														_$28++
													) {
														table_insert(merged, c$9);
													}
													pending_cells = merged;
												} else {
													pending_cells = cells$3;
												}
											}
										}
									}
								}
							}
						}
						flush_row();
						return new Table()
							.set(
								"title",
								title_cell !== undefined && title_cell !== false
									? clean_header_text(title_cell)
									: title_cell,
							)
							.set("title-cell", title_cell)
							.set("headers", headers$1)
							.set("header-cells", header_cells)
							.set("rows", rows)
							.set("line-cells", line_cells$1);
					};
					let find_table_spans;
					find_table_spans = (content$5) => {
						let out$12 = new Table();
						let text$14 = tostring(
							content$5 !== undefined && content$5 !== false ? content$5 : "",
						);
						let i$20 = 1;
						let done$5 = false;
						while (!done$5) {
							let start$1 = string_find_first(text$14, "{|", i$20, true);
							if (!(start$1 !== undefined)) {
								done$5 = true;
							} else {
								let finish$1 = string_find_first(text$14, "|}", start$1, true);
								while (
									finish$1 !== undefined &&
									string_byte(text$14, number(finish$1) + 2) === 125
								) {
									finish$1 = string_find_first(
										text$14,
										"|}",
										number(finish$1) + 2,
										true,
									);
								}
								if (!(finish$1 !== undefined)) {
									done$5 = true;
								} else {
									let stop$2 = number(finish$1) + 1;
									table_insert(
										out$12,
										new Table()
											.set("start", start$1)
											.set("stop", stop$2)
											.set("text", string_sub(text$14, start$1, stop$2)),
									);
									i$20 = stop$2 + 1;
								}
							}
						}
						return out$12;
					};
					return new Table()
						.set("trim", trim$4)
						.set("split-attrs", split_attrs)
						.set("scrape-number", scrape_number$1)
						.set("parse-level-keys", parse_level_keys)
						.set("clean-header-text", clean_header_text)
						.set("split-header-cells", split_header_cells)
						.set("split-row-cells", split_row_cells)
						.set("title-line?", title_line_3f)
						.set("detect-branch", detect_branch)
						.set("parse-table", parse_table)
						.set("find-table-spans", find_table_spans);
				});
				const require$tablecache = once(() => {
					let _local_217_ = require$wikitable();
					let parse_level_keys$1 = field(_local_217_, "parse-level-keys");
					let split_attrs$1 = field(_local_217_, "split-attrs");
					let scrape_number$2 = field(_local_217_, "scrape-number");
					let trim$5 = field(_local_217_, "trim");
					let rof_bug;
					rof_bug = (n$17, offset) => {
						if (le(n$17, 0)) {
							return n$17;
						} else {
							if (offset !== undefined && offset !== false) {
								return number(n$17) + number(offset);
							} else {
								let raw$21 = number(n$17) * 60;
								let fr = math_floor(raw$21 + 0.5);
								let frames;
								if (lt(math_abs(raw$21 - number(fr)), 1.0000000000000001e-9)) {
									frames = number(fr) + 1.5;
								} else {
									frames = number(math_ceil(raw$21)) + 1;
								}
								return (
									number(math_floor((number(frames) / 60) * 1000 + 0.5)) / 1000
								);
							}
						}
					};
					let strip_html;
					strip_html = (s$31) => {
						let t$5 = tostring(
							s$31 !== undefined && s$31 !== false ? s$31 : "",
						);
						if (string_find_first(t$5, "<", 1, true) !== undefined) {
							t$5 = string_gsub_first(t$5, "<ref[^>]*>.-</ref>", "");
							t$5 = string_gsub_first(t$5, "<ref[^>]*/>", "");
							t$5 = string_gsub_first(t$5, "<[^>]+>", "");
						}
						return trim$5(t$5);
					};
					let coerce_cell;
					coerce_cell = (cell$5) => {
						let or_221_ = tonumber(cell$5);
						if (!(or_221_ !== undefined && or_221_ !== false)) {
							let text$15 = strip_html(...results(split_attrs$1(cell$5)));
							or_221_ = tonumber(text$15) ?? text$15;
						}
						return or_221_;
					};
					let set_row_field;
					set_row_field = (row$12, header$1, stripped$1, value$4) => {
						setIndex(row$12, header$1, value$4);
						if (stripped$1 !== header$1) {
							setIndex(row$12, stripped$1, value$4);
						}
						return value$4;
					};
					let level_keys;
					level_keys = (v$16) => {
						if (
							type(v$16) === "number" &&
							ge(v$16, 0) &&
							lt(v$16, 100000000000000) &&
							v$16 === math_floor(v$16)
						) {
							return listOf([undefined, v$16]);
						} else {
							return parse_level_keys$1(v$16);
						}
					};
					let build_table_cache;
					build_table_cache = (table_ast, _3findex_col, cfg$7) => {
						let $1, $2, $3;
						let headers$2 = field(table_ast, "headers");
						let header_keys$1;
						{
							let tbl_26_$3 = new Table();
							let i_27_$3 = 0;
							for (
								let _$29 = 1, $list = ipairs(headers$2), header$2;
								(header$2 = $list[_$29]) !== undefined;
								_$29++
							) {
								let val_28_$3 =
									header$2 !== undefined && header$2 !== false
										? string_gsub_first(self(header$2), "%s+", "")
										: header$2;
								if (undefined !== val_28_$3) {
									i_27_$3 = i_27_$3 + 1;
									setIndex(tbl_26_$3, i_27_$3, val_28_$3);
								}
							}
							header_keys$1 = tbl_26_$3;
						}
						let index_col =
							_3findex_col !== undefined && _3findex_col !== false
								? _3findex_col
								: index(headers$2, 1);
						let cache$1 =
							($1 = field(table_ast, "cache")) !== undefined && $1 !== false
								? $1
								: new Table();
						setIndex(table_ast, "header-keys", header_keys$1);
						setIndex(table_ast, "cache", cache$1);
						if (index_col !== undefined && index_col !== false) {
							let index_key = string_gsub_first(self(index_col), "%s+", "");
							for (
								let _$30 = 1, $list = ipairs(field(table_ast, "rows")), cells$4;
								(cells$4 = $list[_$30]) !== undefined;
								_$30++
							) {
								let row$13 = new Table();
								for (
									let i$21 = 1,
										$end = number(math_min(length(headers$2), length(cells$4)));
									i$21 <= $end;
									i$21 += 1
								) {
									let header$3 = index(headers$2, i$21);
									let header_key = index(header_keys$1, i$21);
									let value$5 = coerce_cell(index(cells$4, i$21));
									let n$18 =
										($2 = index(field(cfg$7, "rof-cols"), header$3)) !==
											undefined && $2 !== false
											? scrape_number$2(value$5)
											: $2;
									if (header$3 !== undefined && header$3 !== false) {
										set_row_field(row$13, header$3, header_key, value$5);
									}
									if (n$18 !== undefined && n$18 !== false) {
										set_row_field(
											row$13,
											text(header$3) + "_ROF",
											text(header_key) + "_ROF",
											rof_bug(n$18, field(cfg$7, "rof-offset")),
										);
									}
								}
								let keys$3 = level_keys(
									($3 = index(row$13, index_col)) !== undefined && $3 !== false
										? $3
										: index(row$13, index_key),
								);
								for (
									let i$22 = length(keys$3), $end = 1;
									i$22 >= $end;
									i$22 += -1
								) {
									let key$8 = index(keys$3, i$22);
									let entry$1;
									if (i$22 === 1) {
										entry$1 = row$13;
									} else {
										let tbl_21_$4 = new Table();
										for (const [k$12, v$17] of pairs(row$13)) {
											if (v$17 === undefined) continue;
											let k_22_$4 = k$12,
												v_23_$4 = v$17;
											if (k_22_$4 !== undefined && v_23_$4 !== undefined) {
												setIndex(tbl_21_$4, k_22_$4, v_23_$4);
											}
										}
										entry$1 = tbl_21_$4;
									}
									if (type(key$8) === "number") {
										setIndex(entry$1, "Level", key$8);
									}
									setIndex(cache$1, key$8, entry$1);
								}
							}
						}
						return cache$1;
					};
					let scopes;
					scopes = (prefix$8) => {
						let out$13 = listOf([undefined, ""]);
						for (
							let $next = string_gmatch(text(prefix$8) + "|", "()|"),
								$result,
								at$2;
							(at$2 = first(($result = $next()))) !== undefined;
						) {
							table_insert(
								out$13,
								string_sub(self(prefix$8), 1, number(at$2) - 1),
							);
						}
						return out$13;
					};
					let register_cache;
					register_cache = (page_cache$2, table_name, cache$2, prefix$9) => {
						let $1, $2;
						for (
							let _$31 = 1, $list = ipairs(scopes(prefix$9)), scope;
							(scope = $list[_$31]) !== undefined;
							_$31++
						) {
							let names$2 =
								($1 = index(page_cache$2, scope)) !== undefined && $1 !== false
									? $1
									: new Table();
							setIndex(page_cache$2, scope, names$2);
							for (
								let _0$1 = 1,
									$list = ipairs(
										listOf([
											undefined,
											table_name,
											string_gsub_first(self(table_name), "%s+", ""),
										]),
									),
									name$39;
								(name$39 = $list[_0$1]) !== undefined;
								_0$1++
							) {
								if (
									scope === prefix$9 ||
									!(
										($2 = index(names$2, name$39)) !== undefined && $2 !== false
									)
								) {
									setIndex(names$2, name$39, cache$2);
								}
							}
						}
						return undefined;
					};
					let scope_page_cache;
					scope_page_cache = (page_cache$3, prefix$10) => {
						let view = new Table();
						for (
							let _$32 = 1, $list = ipairs(scopes(prefix$10)), scope$1;
							(scope$1 = $list[_$32]) !== undefined;
							_$32++
						) {
							for (const [name$40, cache$3] of pairs(
								index(page_cache$3, scope$1),
							)) {
								if (cache$3 === undefined) continue;
								setIndex(view, name$40, cache$3);
							}
						}
						return view;
					};
					let build_page_cache;
					build_page_cache = (tables, prefixes$1, cfg$8) => {
						let $1, $2, $3, $4;
						let page = new Table().set("", new Table());
						let n_by_tab = new Table();
						let first_titles = new Table();
						let first_tab;
						for (
							let i$23 = 1, $list = ipairs(tables), table_ast$1;
							(table_ast$1 = $list[i$23]) !== undefined;
							i$23++
						) {
							let pfx = index(prefixes$1, i$23);
							let tab$1 = first(string_match(self(pfx), "^[^|]*"));
							let slot =
								number(
									($1 = index(n_by_tab, tab$1)) !== undefined && $1 !== false
										? $1
										: 0,
								) + 1;
							let name$41 =
								($4 =
									($2 = field(table_ast$1, "title")) !== undefined &&
									$2 !== false
										? $2
										: ($3 =
													first_tab !== undefined && first_tab !== false
														? tab$1 !== first_tab
														: first_tab) !== undefined && $3 !== false
											? index(first_titles, slot)
											: $3) !== undefined && $4 !== false
									? $4
									: "Table" + text(i$23);
							let idx = index(
								field(table_ast$1, "index"),
								string_gsub_first(self(name$41), "%s+", ""),
							);
							let cache$4 = build_table_cache(table_ast$1, idx, cfg$8);
							setIndex(table_ast$1, "index-col", idx);
							setIndex(n_by_tab, tab$1, slot);
							if (
								!(first_tab !== undefined && first_tab !== false) &&
								tab$1 !== ""
							) {
								first_tab = tab$1;
							}
							if (tab$1 === first_tab) {
								setIndex(first_titles, slot, name$41);
							}
							register_cache(page, name$41, cache$4, pfx);
						}
						return page;
					};
					return new Table()
						.set("rof-bug", rof_bug)
						.set("build-table-cache", build_table_cache)
						.set("build-page-cache", build_page_cache)
						.set("scope-page-cache", scope_page_cache);
				});
				render = require$render();
				const require$init = once(() => {
					let _local_311_ = require$render();
					let render_page$1 = field(_local_311_, "render-page");
					let trim$6;
					trim$6 = (s$32) => {
						return first(
							string_match(
								tostring(s$32 !== undefined && s$32 !== false ? s$32 : ""),
								"^%s*(.-)%s*$",
							),
						);
					};
					let content_arg;
					content_arg = (frame$5) => {
						let args =
							frame$5 !== undefined && frame$5 !== false
								? field(frame$5, "args")
								: frame$5;
						let raw$22 =
							args !== undefined && args !== false ? index(args, 1) : args;
						if (raw$22 === undefined) {
							return "";
						} else {
							return trim$6(raw$22);
						}
					};
					let unescape_entities;
					unescape_entities = (s$33) => {
						let t$6 = tostring(
							s$33 !== undefined && s$33 !== false ? s$33 : "",
						);
						if (string_find_first(t$6, "&", 1, true) !== undefined) {
							t$6 = string_gsub_first(t$6, "&lt;", "<");
							t$6 = string_gsub_first(t$6, "&gt;", ">");
							t$6 = string_gsub_first(t$6, "&amp;", "&");
						}
						return t$6;
					};
					let prepare_content;
					prepare_content = (raw$23) => {
						let $1, $2;
						let unstrip;
						let or_314_ =
							($2 =
								($1 = mw) !== undefined && $1 !== false
									? field(mw, "text")
									: $1) !== undefined && $2 !== false
								? field(field(mw, "text"), "unstripNoWiki")
								: $2;
						if (!(or_314_ !== undefined && or_314_ !== false)) {
							let _315_;
							_315_ = (x) => {
								return x;
							};
							or_314_ = _315_;
						}
						unstrip = or_314_;
						let text$16 = first(
							unstrip(raw$23 !== undefined && raw$23 !== false ? raw$23 : ""),
						);
						return unescape_entities(text$16);
					};
					let preprocess;
					preprocess = (frame$6, out$14) => {
						let $1;
						if (
							frame$6 !== undefined &&
							frame$6 !== false &&
							($1 = field(frame$6, "preprocess")) !== undefined &&
							$1 !== false
						) {
							return method(frame$6, "preprocess", out$14);
						} else {
							return out$14;
						}
					};
					let heeho;
					heeho = (frame$7) => {
						let raw$24 = content_arg(frame$7);
						let content$6 = prepare_content(raw$24);
						if (
							!(content$6 !== undefined && content$6 !== false) ||
							content$6 === ""
						) {
							return "'''Neowbunto''': No valid content found.";
						} else {
							return preprocess(frame$7, render_page$1(content$6, frame$7));
						}
					};
					return new Table()
						.set("heeho", heeho)
						.set("content-arg", content_arg)
						.set("prepare-content", prepare_content);
				});
				let _local_318_ = require$init();
				let prepare_content$1 = field(_local_318_, "prepare-content");
				let _local_319_ = require$wikitable();
				let split_attrs$2 = field(_local_319_, "split-attrs");
				let evaluate;
				evaluate = (text$17, _3fdigits) => {
					let $1, $2, $3;
					let frame$8 = first(field(mw, "getCurrentFrame")());
					let content$7 = prepare_content$1(text$17);
					let cfg$9 = first(field(config, "parse-page-config")(content$7, ""));
					let warnings = new Table();
					let plain$1 = new Table();
					let bugged = new Table();
					let builder$7;
					let _320_;
					if (_3fdigits === 10) {
						_320_ = "%.10f";
					} else {
						_320_ = undefined;
					}
					let _322_;
					_322_ = (_$33, value$6, v_rof$3) => {
						return listOf([undefined, value$6, v_rof$3]);
					};
					let _323_;
					_323_ = (cells$5, n$19) => {
						for (let i$24 = 1, $end = number(n$19); i$24 <= $end; i$24 += 1) {
							let cell$6 = index(cells$5, i$24);
							let _324_;
							_324_ = () => {
								if (type(cell$6) === "table") {
									return cell$6;
								} else {
									return listOf([undefined, ...results(split_attrs$2(cell$6))]);
								}
							};
							let _let_325_ = _324_();
							let value$7 = index(_let_325_, 1);
							let v_rof$4 = index(_let_325_, 2);
							table_insert(plain$1, value$7);
							table_insert(
								bugged,
								v_rof$4 !== undefined && v_rof$4 !== false ? v_rof$4 : value$7,
							);
						}
						return "";
					};
					builder$7 = new Table()
						.set("pattern", _320_)
						.set("cell", _322_)
						.set("row", _323_);
					let _326_;
					_326_ = (message, name$42, text0) => {
						return table_insert(
							warnings,
							new Table()
								.set("message", message)
								.set("name", name$42)
								.set("text", text0),
						);
					};
					setIndex(mw, "addWarning", _326_);
					$1 = field(render, "walk-page")(
						field(render, "strip-var-blocks")(content$7),
						cfg$9,
						frame$8,
						builder$7,
					);
					let page$1 = nth($1, 0),
						ctx$38 = nth($1, 1),
						tables$1 = nth($1, 2);
					let show;
					show = (s$34, _3fformula_env) => {
						if (string_find_first(self(s$34), "$", 1, true) !== undefined) {
							let text0$1;
							if (_3fformula_env !== undefined && _3fformula_env !== false) {
								text0$1 = field(render, "hide-failed")(s$34, _3fformula_env);
							} else {
								text0$1 = s$34;
							}
							return method(
								frame$8,
								"preprocess",
								field(render, "finish")(text0$1, ctx$38),
							);
						} else {
							return method(frame$8, "preprocess", s$34);
						}
					};
					let rows_from;
					rows_from = (cells$6) => {
						let at$3 = 0;
						let _330_;
						_330_ = (_329_) => {
							let rows$1 = field(_329_, "rows");
							let tbl_26_$4 = new Table();
							let i_27_$4 = 0;
							for (
								let _$34 = 1, $list = ipairs(rows$1), row$14;
								(row$14 = $list[_$34]) !== undefined;
								_$34++
							) {
								let val_28_$4;
								{
									let tbl_26_0 = new Table();
									let i_27_0 = 0;
									for (
										let _0$2 = 1, $list = ipairs(row$14), _1;
										(_1 = $list[_0$2]) !== undefined;
										_0$2++
									) {
										let val_28_0;
										{
											at$3 = at$3 + 1;
											val_28_0 = first(
												show(index(cells$6, at$3), field(cfg$9, "formula-env")),
											);
										}
										if (undefined !== val_28_0) {
											i_27_0 = i_27_0 + 1;
											setIndex(tbl_26_0, i_27_0, val_28_0);
										}
									}
									val_28_$4 = tbl_26_0;
								}
								if (undefined !== val_28_$4) {
									i_27_$4 = i_27_$4 + 1;
									setIndex(tbl_26_$4, i_27_$4, val_28_$4);
								}
							}
							return tbl_26_$4;
						};
						return _330_;
					};
					field(render, "finish")(page$1, ctx$38);
					let plain_rows = rows_from(plain$1);
					let bugged_rows = rows_from(bugged);
					let _333_;
					{
						let tbl_26_$5 = new Table();
						let i_27_$5 = 0;
						for (
							let _$35 = 1, $list = ipairs(tables$1), ast$14;
							(ast$14 = $list[_$35]) !== undefined;
							_$35++
						) {
							let val_28_$5;
							let _334_;
							{
								let tbl_26_0$1 = new Table();
								let i_27_0$1 = 0;
								for (
									let _0$3 = 1,
										$list = ipairs(field(ast$14, "header-cells")),
										cell$7;
									(cell$7 = $list[_0$3]) !== undefined;
									_0$3++
								) {
									let val_28_0$1 = first(show(first(split_attrs$2(cell$7))));
									if (undefined !== val_28_0$1) {
										i_27_0$1 = i_27_0$1 + 1;
										setIndex(tbl_26_0$1, i_27_0$1, val_28_0$1);
									}
								}
								_334_ = tbl_26_0$1;
							}
							let _336_;
							if (
								($2 = first(next(field(cfg$9, "rof-cols")))) !== undefined &&
								$2 !== false
							) {
								_336_ = first(bugged_rows(ast$14));
							} else {
								_336_ = undefined;
							}
							val_28_$5 = new Table()
								.set(
									"title",
									first(
										show(
											($3 = field(ast$14, "title-cell")) !== undefined &&
												$3 !== false
												? $3
												: "",
										),
									),
								)
								.set("headers", _334_)
								.set("rows", first(plain_rows(ast$14)))
								.set("rof", _336_);
							if (undefined !== val_28_$5) {
								i_27_$5 = i_27_$5 + 1;
								setIndex(tbl_26_$5, i_27_$5, val_28_$5);
							}
						}
						_333_ = tbl_26_$5;
					}
					return new Table().set("tables", _333_).set("warnings", warnings);
				};
				return new Table().set("evaluate", evaluate);
			})(),
		),
	);
}
