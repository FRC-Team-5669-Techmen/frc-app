/**
 * Never remove a feature without Mr. Pina's say (2026-12-07). The guard
 * (tools/feature-guard.mjs) must see this change take no button, link, option,
 * label or page off a screen unless docs/feature-removals/ records his words or
 * the replacement. Both directions: a throwaway repository proves the guard
 * flags a removed button, passes a reworded one, and passes an approved removal.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { check, controlsIn } from '../tools/feature-guard.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

describe('feature guard on this change', () => {
	it('takes no user-facing feature away without his say', () => {
		const r = check(ROOT);
		if (r.skipped) {
			console.log(`feature guard skipped: ${r.skipped}`);
			return;
		}
		const lines = r.removed.map((x) => `${x.item} (${x.files.join(', ')})`);
		expect(r.problems, 'docs/feature-removals entries need his_words or a replaced_by that exists').toEqual([]);
		expect(lines, 'Put these back, or record each in docs/feature-removals/ (see its README)').toEqual([]);
	}, 120_000); // reads every screen at the base commit: 31 s alone on 2026-12-31
});

describe('feature guard, both directions', () => {
	const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' });
	function repo(files) {
		const dir = mkdtempSync(join(tmpdir(), 'fg-'));
		git(dir, 'init', '-q');
		git(dir, 'config', 'user.email', 't@example.com');
		git(dir, 'config', 'user.name', 't');
		writeFileSync(join(dir, 'feature-guard.json'), JSON.stringify({ roots: ['src'], extensions: [".svelte"], routes: "sveltekit" }));
		for (const [f, t] of Object.entries(files)) {
			mkdirSync(join(dir, f, '..'), { recursive: true });
			writeFileSync(join(dir, f), t);
		}
		git(dir, 'add', '-A');
		git(dir, 'commit', '-qm', 'base');
		return dir;
	}
	const MENU = '<button onclick={() => go("a")}>Saved presets</button>\n<button aria-label="Pause race" onclick={pause}></button>\n<a href="/x">Mark read</a>';

	it('reads controls through Svelte expressions and icon buttons', () => {
		const c = [...controlsIn(MENU, 'src/lib/Menu.svelte')];
		expect(c).toEqual(expect.arrayContaining(['control:saved presets', 'control:pause race', 'control:mark read']));
	});

	it('flags a removed button and a removed page', () => {
		const dir = repo({ 'src/lib/Menu.svelte': MENU, 'src/routes/garage/+page.svelte': '<h1>Garage</h1>' });
		try {
			writeFileSync(join(dir, 'src/lib/Menu.svelte'), MENU.replace(/<button onclick[^\n]*\n/, ''));
			rmSync(join(dir, 'src/routes/garage'), { recursive: true });
			const r = check(dir, { base: 'HEAD' });
			expect(r.removed.map((x) => x.item).sort()).toEqual(['control:saved presets', 'page:/garage']);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('passes a reworded control, a moved control and an approved removal', () => {
		const dir = repo({ 'src/lib/Menu.svelte': MENU, 'src/lib/Other.svelte': '<p>x</p>' });
		try {
			writeFileSync(join(dir, 'src/lib/Menu.svelte'), MENU.replace('Mark read', 'Mark all read').replace(/<button onclick[^\n]*\n/, ''));
			writeFileSync(join(dir, 'src/lib/Other.svelte'), '<button aria-label="Pause race"></button>');
			expect(check(dir, { base: 'HEAD' }).removed).toHaveLength(1);
			mkdirSync(join(dir, 'docs/feature-removals'), { recursive: true });
			writeFileSync(join(dir, 'docs/feature-removals/presets.md'), '---\nremoved:\n  - "saved presets"\nhis_words: "2026-12-07, test: drop it"\n---\n');
			const r = check(dir, { base: 'HEAD' });
			expect(r.removed).toEqual([]);
			expect(r.problems).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('refuses an entry with neither his words nor a real replacement', () => {
		const dir = repo({ 'src/lib/Menu.svelte': MENU });
		try {
			mkdirSync(join(dir, 'docs/feature-removals'), { recursive: true });
			writeFileSync(join(dir, 'docs/feature-removals/bad.md'), '---\nremoved:\n  - "saved presets"\nreplaced_by:\n  - "nothing like it"\n---\n');
			writeFileSync(join(dir, 'docs/feature-removals/bare.md'), '---\nremoved:\n  - "mark read"\n---\n');
			expect(check(dir, { base: 'HEAD' }).problems).toHaveLength(2);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
