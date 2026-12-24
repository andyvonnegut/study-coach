"use client";

/** Opens the browser's print dialog; choosing "Save as PDF" there keeps the links inside the report working. */
export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">
      Save as PDF / Print
    </button>
  );
}
