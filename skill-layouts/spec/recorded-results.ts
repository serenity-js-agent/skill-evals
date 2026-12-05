// Results directories, in the results format, for the specs of what reads recorded rounds.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { Conditions, PlannedRun, Reviews } from '../src/results/schemas.ts';

/** A run of a recorded round, with what its plan has, but for the defaults: Kiro's, its first repeat */
export type RecordedRun = Pick<PlannedRun, 'id' | 'case'> & Partial<Omit<PlannedRun, 'id' | 'case'>>;

const SHA = `sha256:${ 'a'.repeat(64) }`;

/** What a results directory's runs evaluated, with the template's commit and the local API server's port given */
export function conditionsOf({ templateCommit, port }: { templateCommit: string, port: number }): Conditions {
    return {
        packages: { kind: 'checkouts', checkouts: [ { path: 'serenity-js', commit: '9'.repeat(40) } ], tarballs: {} },
        skills: { shipped: true, hash: SHA, hidden: [] },
        specs: { commit: null, cases: {} },
        templates: { 'https://github.com/serenity-js/serenity-js-mocha-template': templateCommit },
        lockfiles: {},
        apiServer: { port },
        agents: {},
    };
}

function write(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
}

/**
 * Writes a results directory: the plan, in the order the runs are given, the conditions, the reviews, when there are
 * any, and an empty diff.patch for each run, which a test can overwrite
 */
export function writeResults(directory: string, { runs, reviews, templateCommit = 'a'.repeat(40), port = 4170 }: { runs: readonly RecordedRun[], reviews?: Reviews, templateCommit?: string, port?: number }): void {
    const plan: PlannedRun[] = runs.map((run, index) => ({ agent: 'kiro', repeat: 1, order: index + 1, ...run }));
    write(join(directory, 'plan.json'), JSON.stringify(plan));
    write(join(directory, 'conditions.json'), JSON.stringify(conditionsOf({ templateCommit, port })));
    if (reviews) {
        write(join(directory, 'reviews.json'), JSON.stringify(reviews));
    }
    for (const run of plan) {
        write(join(directory, 'runs', run.id, 'diff.patch'), '');
    }
}

/** The reviewer's verdicts on a run, each held out, as in a round the guide cites nothing of */
export function reviewOf(verdicts: Record<string, 'pass' | 'fail' | 'n/a'>): Reviews[string] {
    return Object.fromEntries(Object.entries(verdicts).map(([ rule, verdict ]) => [ rule, { verdict, heldOut: true } ]));
}
