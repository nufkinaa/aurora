// Another face (and name): saved on the server, shown everywhere here at once. `dropPhoto`: the picture of you makes room for it.
import {apiRequest, Profile} from './api';
import {patchMe} from './navSection';

export const saveFace = async (id: string, face: {name?: string; avatar: string; color: string}, dropPhoto: boolean) => {
  const of = `/api/profiles/${encodeURIComponent(id)}`;
  const p = await apiRequest<Profile>(of, {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(face)});
  if (dropPhoto) await apiRequest(`${of}/avatar-image`, {method: 'DELETE'});
  patchMe(id, {name: p.name, avatar: p.avatar, color: p.color, ...(dropPhoto ? {avatarImage: null} : {})});
};
