interface TablePdfOptions {
    margin: number;
    filename: string;
    image: { type: 'jpeg' | 'png'; quality: number };
    html2canvas: { scale: number };
    jsPDF: { unit: string; format: string; orientation: 'portrait' | 'landscape' };
}

/** Whether this browser can draw on a canvas of this size: above its limit nothing appears, without an error. */
function canDraw(width: number, height: number): boolean {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
        const context = canvas.getContext('2d')!;
        context.fillRect(width - 1, height - 1, 1, 1);
        return context.getImageData(width - 1, height - 1, 1, 1).data[3] > 0;
    } catch {
        return false;
    } finally {
        canvas.width = 0; // Frees the memory now; such a canvas can take hundreds of megabytes.
    }
}

/** Shares the table rows of `source` among `count` copies of it. Only the first keeps what precedes the table. */
function splitTable(source: HTMLElement, count: number): HTMLElement[] {
    const table = source.querySelector('table')!;
    const rows = [...table.tBodies[0].rows];
    const size = Math.ceil(rows.length / count);
    const parts = [source];
    for (let start = size; start < rows.length; start += size) {
        const part = source.cloneNode(false) as HTMLElement;
        const body = document.createElement('tbody');
        rows.slice(start, start + size).forEach((row) => body.appendChild(row));
        const partTable = part.appendChild(table.cloneNode(false));
        partTable.appendChild(table.tHead!.cloneNode(true));
        partTable.appendChild(body);
        parts.push(part);
    }
    return parts;
}

/**
 * Saves an element that ends with a table as a PDF. html2pdf draws the whole element on one canvas, which
 * stays blank above the browser's size limit (in Chrome 65,535 px, about 1,100 rows). A table that does
 * not fit is drawn in parts, each on a new page with the column headings.
 */
export async function saveTablePdf(source: HTMLElement, options: TablePdfOptions): Promise<void> {
    const { default: html2pdf } = await import('html2pdf.js');
    const worker = html2pdf().set(options);
    const { scale } = options.html2canvas;

    const draw = async (element: HTMLElement): Promise<void> => {
        await worker.from(element).toContainer();
        const { width, height } = (await worker.get('container') as HTMLElement).getBoundingClientRect();
        const rowCount = element.querySelectorAll('tbody tr').length;
        let parts = 1;
        while (!canDraw(Math.ceil(width) * scale, Math.ceil(height / parts) * scale)) {
            if (parts >= rowCount) throw new Error('A table row is too tall to draw');
            parts *= 2;
        }
        if (parts > 1) {
            (await worker.get('overlay') as HTMLElement).remove();
            for (const part of splitTable(element, parts)) await draw(part);
            return;
        }
        await worker.toCanvas();
        (await worker.get('pdf'))?.addPage();
        await worker.toPdf();
        // iOS limits the memory of all canvases together, and counts a used one until it is collected.
        (await worker.get('canvas') as HTMLCanvasElement).width = 0;
    };

    try {
        await draw(source);
    } finally {
        // html2pdf covers the page with its working copy, and takes it away only after drawing.
        (await worker.get('overlay') as HTMLElement | null)?.remove();
    }
    await worker.save();
}
