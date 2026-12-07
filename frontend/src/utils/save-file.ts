/** Hands a file to the browser's download, as a link to it would. */
export function saveFile(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // the download has taken the file by the next task
  setTimeout(() => URL.revokeObjectURL(url));
}
