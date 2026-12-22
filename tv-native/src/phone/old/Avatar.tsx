// The old face on the new one (../ui/Face.tsx).
import React from 'react';
import Face from '../ui/Face';

const Avatar = ({p, size}: {p: React.ComponentProps<typeof Face>['who']; size: number; round?: boolean}) => <Face who={p} size={size} />;
export default Avatar;
