export function ExcursionChip({ count, empty }: { count: number; empty?: boolean }) {
  if (empty) return <span class="chip">No readings</span>;
  return count === 0 ? (
    <span class="chip ok">No excursions</span>
  ) : (
    <span class="chip bad">
      {count} excursion{count === 1 ? '' : 's'}
    </span>
  );
}

export function download(filename: string, text: string) {
  const file = new File([text], filename, { type: 'text/csv' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (matchMedia('(pointer: coarse)').matches && nav.canShare?.({ files: [file] })) {
    nav.share({ files: [file], title: filename }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
