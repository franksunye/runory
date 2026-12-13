// Keep private task IDs out of login requests, analytics query strings and referrers.
// Resume only known staff destinations. Every page fetches its authorization anew.
export function fieldDestination(path: string) {
  return /^\/m\/w\/[a-zA-Z0-9_-]{1,160}\/(?:schedule|(?:visits|work)\/[a-zA-Z0-9_-]{1,160})$/.test(path)
    ? path : "/m";
}

export function fieldLoginSuffix(path: string) {
  const target = fieldDestination(path);
  return "?surface=field" + (target === "/m" ? "" : "#resume=" + target);
}

export function resumeFieldLogin(hash: string) {
  return fieldDestination(hash.startsWith("#resume=") ? hash.slice(8) : "");
}
