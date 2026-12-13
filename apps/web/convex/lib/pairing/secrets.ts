import { hashConfirmToken, newConfirmToken } from "../confirmToken.ts";

/** A 256-bit hex secret (pairing code, poll secret, or any other pairing-issued token). Action-only. */
export const newPairingSecret = newConfirmToken;
export const hashPairingSecret = hashConfirmToken;
