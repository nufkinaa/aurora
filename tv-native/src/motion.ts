import {startTransition} from 'react';

/** State that changes what is MOUNTED, moved off the input path. React may
 *  interrupt it for the next keypress instead of finishing it first. */
export const defer = (fn: () => void) => startTransition(fn);
