/** Client-side PDF export. jsPDF is loaded on demand so it never weighs down page loads. */
export interface PdfSection {
  heading?: string;
  paragraphs?: string[];
  table?: { head: string[]; body: (string | number)[][]; align?: ("left" | "right")[] };
}

export async function exportPdf(opts: { title: string; subtitle?: string; businessName?: string; sections: PdfSection[]; filename: string; footnote?: string }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth();
  const M = 48;
  let y = M;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(120);
  doc.text(`${opts.businessName ?? "OwnerOS"} · Generated ${new Date().toLocaleString()}`, M, y);
  y += 22;
  doc.setTextColor(20);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(opts.title, M, y);
  y += 16;
  if (opts.subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(100);
    doc.text(opts.subtitle, M, y);
    y += 14;
  }
  y += 8;
  for (const s of opts.sections) {
    if (y > 700) { doc.addPage(); y = M; }
    if (s.heading) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11.5);
      doc.setTextColor(20);
      doc.text(s.heading, M, y);
      y += 14;
    }
    if (s.paragraphs) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(50);
      for (const p of s.paragraphs) {
        const lines = doc.splitTextToSize(p, W - M * 2) as string[];
        if (y + lines.length * 13 > 740) { doc.addPage(); y = M; }
        doc.text(lines, M, y);
        y += lines.length * 13 + 4;
      }
    }
    if (s.table) {
      const align = s.table.align ?? [];
      autoTable(doc, {
        startY: y,
        head: [s.table.head],
        body: s.table.body.map((r) => r.map(String)),
        margin: { left: M, right: M },
        styles: { font: "helvetica", fontSize: 8.5, cellPadding: 4, textColor: 40, lineColor: 230, lineWidth: 0.5 },
        headStyles: { fillColor: [245, 245, 244], textColor: 60, fontStyle: "bold" },
        columnStyles: Object.fromEntries(align.map((a, i) => [i, { halign: a }])),
        theme: "grid",
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 18;
    }
    y += 6;
  }
  if (opts.footnote) {
    if (y > 720) { doc.addPage(); y = M; }
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.setTextColor(120);
    doc.text(doc.splitTextToSize(opts.footnote, W - M * 2) as string[], M, y);
  }
  doc.save(opts.filename);
}
