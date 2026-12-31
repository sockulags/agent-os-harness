/** Only one mode should receive the user's voice at a time. */
let taken = false;
export const MICROPHONE_TAKEN = "Another part of Squad is listening. Stop it before using the microphone here.";
export const microphoneTaken = () => taken;
export function takeMicrophone() {
  if (taken) throw new Error(MICROPHONE_TAKEN);
  taken = true;
  return () => { taken = false; };
}
