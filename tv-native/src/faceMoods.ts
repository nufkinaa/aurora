// The faces somebody is offered, and the moods they are sorted by: the same rules on the TV and on the phone.
import {Character, FACES, MOODS} from './faceList';

/** Those for grown-ups are not for Children mode. */
export const offeredTo = (kid: boolean) => FACES.filter(f => !(f.grown && kid));

/** The words over them: "All", and every mood that one of them has. */
export const moodsOf = (faces: Character[]) => [{id: '', says: 'All'}, ...MOODS.filter(m => faces.some(f => f.mood === m.id))];

export const inMood = (faces: Character[], mood: string) => (mood ? faces.filter(f => f.mood === mood) : faces);

/** Which one a remote that comes down from the words finds: their own where it is in sight (among the first `seen`), else the first. */
export const landing = (faces: Character[], mine: Character | null, seen: number) => (mine && faces.slice(0, seen).includes(mine) ? mine : faces[0]);
