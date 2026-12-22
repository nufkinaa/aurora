// The first page where the server wants a sign-in: whoever signed in here last by their face, else the
// question who it is (auth/AuthDoor.tsx).
import React, {useEffect, useState} from 'react';
import AuthDoor from '../auth/AuthDoor';
import {Door} from '../auth/Door';
import {Last, loadLast, OnSignedIn} from '../auth/state';

export default function SignIn({onSignedIn, notice}: {onSignedIn: OnSignedIn; notice: string}) {
  const [last, setLast] = useState<Last | null | undefined>(undefined);
  useEffect(() => {
    loadLast().then(setLast);
  }, []);
  return last === undefined ? <Door /> : <AuthDoor last={last} onSignedIn={onSignedIn} notice={notice} />;
}
