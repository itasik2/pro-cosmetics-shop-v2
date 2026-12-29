export function addressKey(value: string): string {
 return value.normalize("NFKC").toLocaleLowerCase("ru").replace(/[^\p{L}\p{N}/-]+/gu," ").trim();
}
