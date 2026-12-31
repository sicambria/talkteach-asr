/** Save a Blob as a file, entirely on this computer. */
export function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  // Revoking at once can cancel the save in some webviews.
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
