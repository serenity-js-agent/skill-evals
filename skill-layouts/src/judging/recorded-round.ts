import { basename, dirname, join } from 'node:path';

import { urlsOf } from '../api-server.ts';
import { fillInUrls, promptFor, type Request } from '../requests.ts';
import { ResultsDirectory } from '../results/results-directory.ts';
import type { PlannedRun } from '../results/schemas.ts';
import type { Blinding } from '../shell/blinding.ts';
import { JudgeBrief, type JudgeRule } from './brief.ts';
import type { Filesystem } from './filesystem.ts';
import type { StartingProject } from './starting-project.ts';
import { Verdict } from './verdict.ts';

/** A run the reviewer scored: the verdicts they gave, item by item, without the items they left blank, and its diff and reply. */
export class ReviewedRun {

    static of({ round, run, verdicts, diff, reply }: { round: string, run: PlannedRun, verdicts: ReadonlyMap<string, Verdict>, diff: string, reply: string }): ReviewedRun {
        return new ReviewedRun(round, run, verdicts, diff, reply);
    }

    readonly round: string;
    readonly run: PlannedRun;
    /** The reviewer's verdicts, in the checklist's order */
    readonly verdicts: ReadonlyMap<string, Verdict>;
    readonly diff: string;
    /** What the agent said at the end, or '' */
    readonly reply: string;

    private constructor(round: string, run: PlannedRun, verdicts: ReadonlyMap<string, Verdict>, diff: string, reply: string) {
        this.round = round;
        this.run = run;
        this.verdicts = verdicts;
        this.diff = diff;
        this.reply = reply;
    }

    get id(): string {
        return this.run.id;
    }

    /**
     * What the judge is given about the run: what the reviewer's packet had, blinded, the project before and after,
     * when it could be rebuilt, the rules, those the request exercises first, and the request's reference solution,
     * without its expected value's marker, with the round's URLs filled in.
     */
    brief({ rules, request, port, project, exercises, reference, blinding }: {
        rules: readonly JudgeRule[],
        request: Request,
        port: number,
        project: StartingProject | undefined,
        exercises: (request: string, rule: string) => boolean,
        reference: ReadonlyMap<string, string>,
        blinding: Blinding,
    }): JudgeBrief {
        const urls = urlsOf(port);
        const exercised = rules.filter(rule => exercises(request.id, rule.id));
        return JudgeBrief.of({
            request: promptFor(request, urls),
            diff: this.diff,
            reply: this.reply,
            rules: [ ...exercised, ...rules.filter(rule => ! exercised.includes(rule)) ],
            exercised: exercised.map(rule => rule.id),
            reference: new Map([ ...reference ].map(([ file, content ]) => [ file, fillInUrls(content, urls) ])),
            ...(project ? { project } : {}),
        }, blinding);
    }
}

/** A round the reviewer scored: its name, the runs they reviewed, and the template commit and port the runs had. */
export class RecordedRound {

    /** A round's name: its directory's, which the calibration's sessions are kept under. */
    static nameOf(directory: string): string {
        return basename(directory);
    }

    static of({ name, reviewedRuns, templateCommit, port }: { name: string, reviewedRuns: readonly ReviewedRun[], templateCommit: string, port: number }): RecordedRound {
        return new RecordedRound(name, reviewedRuns, templateCommit, port);
    }

    readonly name: string;
    readonly reviewedRuns: readonly ReviewedRun[];
    readonly templateCommit: string;
    readonly port: number;

    private constructor(name: string, reviewedRuns: readonly ReviewedRun[], templateCommit: string, port: number) {
        this.name = name;
        this.reviewedRuns = reviewedRuns;
        this.templateCommit = templateCommit;
        this.port = port;
    }
}

export type RoundsFilesystem = Pick<Filesystem, 'readFile' | 'writeFile' | 'exists' | 'entriesUnder'>;

/**
 * Reads the rounds the reviewer scored, for the checklist's items. A round is a results directory, or a directory of
 * them, one for each condition its runs were made in, as a converted round of the layouts evaluation has one for
 * each layout.
 */
export class RecordedRounds {

    private readonly items: readonly string[];
    private readonly filesystem: RoundsFilesystem;

    /** For the checklist's `items`, in its order */
    constructor({ items, filesystem }: { items: readonly string[], filesystem: RoundsFilesystem }) {
        this.items = items;
        this.filesystem = filesystem;
    }

    /**
     * The round in `directory`, with the runs the reviewer gave a verdict on at least one item of, in the round's
     * order. It refuses a directory that isn't a round, the reviewer's verdicts on a run the plan doesn't have, a
     * reviewed run without its diff, two runs of one ID or in one place of the order, and a round whose results
     * directories don't record one template commit and one local API server's port, naming the round.
     */
    read(directory: string, name: string = RecordedRound.nameOf(directory)): RecordedRound {
        const resultsDirectories = this.resultsDirectoriesIn(directory).map(path => new ResultsDirectory(path, this.filesystem));
        const runs = resultsDirectories
            .flatMap(results => {
                const reviews = results.reviews();
                const plan = results.plan() ?? [];
                const unplanned = Object.keys(reviews).filter(id => ! plan.some(planned => planned.id === id));
                if (unplanned.length > 0) {
                    throw new Error(`${ join(results.directory, 'reviews.json') } has the reviewer's verdicts on ${ unplanned.join(', ') }, which ${ join(results.directory, ResultsDirectory.planFile) } doesn't plan`);
                }
                return plan.map(planned => ({ results, planned, review: reviews[planned.id] ?? {} }));
            })
            .sort((one, other) => one.planned.order - other.planned.order);
        RecordedRounds.refuseRepeats(name, runs);
        const reviewedRuns = runs
            .flatMap(({ results, planned, review }) => {
                const verdicts = new Map(this.items.flatMap(item => review[item] ? [ [ item, Verdict.of(review[item].verdict) ] as const ] : []));
                if (verdicts.size === 0) {
                    return [];
                }
                const diff = results.readRun(planned.id, 'diff');
                if (diff === undefined) {
                    throw new Error(`run ${ planned.id }, in ${ name }, was reviewed, but has no diff.patch`);
                }
                return [ ReviewedRun.of({ round: name, run: planned, verdicts, diff, reply: results.readRun(planned.id, 'reply') ?? '' }) ];
            });
        const conditions = resultsDirectories.map(results => {
            const recorded = results.conditions();
            if (recorded === undefined) {
                throw new Error(`${ name }'s ${ results.directory } has no conditions.json, which records the template's commit and the local API server's port the runs had`);
            }
            return recorded;
        });
        const commits = [ ...new Set(conditions.flatMap(recorded => Object.values(recorded.templates))) ];
        if (commits.length !== 1) {
            throw new Error(`${ name }'s runs started from ${ commits.length === 0 ? 'no template commit' : `${ commits.length } template commits, ${ commits.join(', ') }` }, as their conditions.json record them, and a round is rebuilt from one`);
        }
        const ports = [ ...new Set(conditions.map(recorded => recorded.apiServer.port)) ];
        if (ports.length !== 1) {
            throw new Error(`${ name }'s runs had the local API server on ${ ports.length } ports, ${ ports.join(', ') }, as their conditions.json record them, and the URLs the runs were given name one`);
        }
        return RecordedRound.of({ name, reviewedRuns, templateCommit: commits[0], port: ports[0] });
    }

    /** Refuses two runs of one ID, whose sessions and rebuilt projects would be kept in one place, and two in one place of the order */
    private static refuseRepeats(name: string, runs: ReadonlyArray<{ results: ResultsDirectory, planned: PlannedRun }>): void {
        for (const [ index, { results, planned } ] of runs.entries()) {
            const sameId = runs.findIndex(other => other.planned.id === planned.id);
            if (sameId !== index) {
                throw new Error(`${ name } has two runs ${ planned.id }, in ${ runs[sameId].results.directory } and ${ results.directory }: a round's runs each have an ID of their own`);
            }
            const sameOrder = runs.findIndex(other => other.planned.order === planned.order);
            if (sameOrder !== index) {
                throw new Error(`${ name } has two runs in place ${ planned.order } of its order, ${ runs[sameOrder].planned.id } and ${ planned.id }, in ${ runs[sameOrder].results.directory } and ${ results.directory }`);
            }
        }
    }

    /** `directory`, when it's a results directory, or the results directories in it; and it refuses anything else */
    private resultsDirectoriesIn(directory: string): string[] {
        if (this.filesystem.exists(join(directory, ResultsDirectory.planFile))) {
            return [ directory ];
        }
        const inside = this.filesystem.exists(directory)
            ? this.filesystem.entriesUnder(directory).filter(entry => entry === `${ dirname(entry) }/${ ResultsDirectory.planFile }` && ! dirname(entry).includes('/')).map(entry => join(directory, dirname(entry)))
            : [];
        if (inside.length === 0) {
            const original = [ join(directory, 'mapping.json'), join(directory, 'pilot', 'mapping.json') ].some(path => this.filesystem.exists(path))
                ? '. It has a mapping.json, as the layouts evaluation recorded its rounds: convert them first, with scripts/convert-rounds.ts'
                : '';
            throw new Error(`${ directory } isn't a round's results: it has no ${ ResultsDirectory.planFile }, and no directory in it has one${ original }`);
        }
        return inside.sort();
    }
}
