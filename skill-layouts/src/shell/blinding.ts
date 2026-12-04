// What the judge isn't shown of a run's skills, in its diff and its reply.
import { escaped, type SkillDirectories } from '../skill-directories.ts';

/**
 * What hides a run's skills from the judge, since they'd tell it the condition the run was made in: every path into the
 * skill directories, and every skill's name.
 */
export class Blinding {

    static of(directories: SkillDirectories, skills: readonly string[]): Blinding {
        return new Blinding(directories, skills);
    }

    private readonly directories: SkillDirectories;
    /** The names of the skills to hide, or none */
    private readonly skills: readonly string[];

    private constructor(directories: SkillDirectories, skills: readonly string[]) {
        this.directories = directories;
        this.skills = skills;
    }

    /** `text`, such as a diff or a reply, with `[skill file]` for each path into a skill directory, and `[skill]` for each word that starts with a skill's name */
    blind(text: string): string {
        const withoutPaths = this.directories.withPathsReplaced(text, '[skill file]');
        if (this.skills.length === 0) {
            return withoutPaths;
        }
        // a word that starts with a skill's name, such as serenity-js-screenplay-draft
        return withoutPaths.replace(new RegExp(`\\b(?:${ this.skills.map(escaped).join('|') })[\\da-z-]*`, 'g'), '[skill]');
    }
}
