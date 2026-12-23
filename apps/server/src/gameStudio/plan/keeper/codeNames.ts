const CODE =
  /\.(?:html?|[cm]?[jt]sx?|vue|svelte|py|gd|cs|lua|rs|go|c|cpp|h|hpp|java|kt|swift|dart|rb|php)$/iu;

export const isCode = (path: string) => CODE.test(path) && !/\.(?:min|d)\.[a-z]+$/iu.test(path);

const DECLARED = [
  /\b(?:function\*?|class|def|func|fn|struct|interface|enum|trait|signal)\s+([\p{L}_$][\p{L}\p{N}_$]{2,})/gu,
  /\b(?:const|let|var)\s+([\p{L}_$][\p{L}\p{N}_$]{2,})\s*=\s*(?:async\s*)?(?:function\b|\([^()]*\)\s*=>|[\p{L}_$][\p{L}\p{N}_$]*\s*=>)/gu,
  // C#, C++ and Java say what a method returns before its name.
  /^\s*(?:(?:public|private|protected|internal|static|override|virtual|async)\s+)+[\w<>[\],.?]+\s+([\p{L}_][\p{L}\p{N}_]{2,})\s*\(/gmu,
];
const ANY = /^(?:main|init|constructor|render|start|update|test|default|exports?)$/iu;

/** The functions and classes a file declares, whose names tell what is in a game or an app. */
export function codeNames(code: string): ReadonlyArray<string> {
  const names = new Set<string>();
  for (const pattern of DECLARED) {
    for (const [, name] of code.matchAll(pattern)) if (name && !ANY.test(name)) names.add(name);
  }
  return [...names];
}
