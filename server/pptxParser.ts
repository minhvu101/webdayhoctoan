import JSZip from 'jszip';

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractParagraphsFromSlideXml(xml: string): string {
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) || [];

  for (const pXml of pMatches) {
    const tMatches = pXml.match(/<(?:a|m):t\b[^>]*>([\s\S]*?)<\/(?:a|m):t>/g) || [];
    const line = tMatches
      .map((tag) => {
        const inner = tag.replace(/^<(?:a|m):t\b[^>]*>/, '').replace(/<\/(?:a|m):t>$/, '');
        return decodeXmlEntities(inner);
      })
      .join('')
      .trim();
    if (line) {
      paragraphs.push(line);
    }
  }

  return paragraphs.join('\n');
}

export async function extractTextFromPptx(buffer: Buffer): Promise<{
  slideCount: number;
  summaryText: string;
}> {
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const numB = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return numA - numB;
    });

  const sections: string[] = [];

  for (const entryName of slideEntries) {
    const slideNum = entryName.match(/slide(\d+)\.xml/i)?.[1] || '?';
    const xml = await zip.files[entryName].async('text');
    const bodyText = extractParagraphsFromSlideXml(xml);

    let notesText = '';
    const noteEntryName = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    if (zip.files[noteEntryName]) {
      const noteXml = await zip.files[noteEntryName].async('text');
      notesText = extractParagraphsFromSlideXml(noteXml);
    }

    if (bodyText || notesText) {
      let block = `[Slide cũ ${slideNum}]\n${bodyText || '(Trống)'}`;
      if (notesText) {
        block += `\nGhi chú slide ${slideNum}: ${notesText}`;
      }
      sections.push(block);
    }
  }

  return {
    slideCount: slideEntries.length,
    summaryText: sections.join('\n\n'),
  };
}
