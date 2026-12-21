/**
 * sequenceParser.worker.js
 *
 * Off-main-thread parser for standard & large sequence files (>10 kb plasmids, 1 MB+ genomes)
 * so the UI loading animation remains smooth at 60 FPS while bio-parsers and
 * tidyUpSequenceData normalize annotations and sequence strings.
 */
import { anyToJson } from "@teselagen/bio-parsers";
import { tidyUpSequenceData, defaultEnzymesByName } from "@teselagen/sequence-utils";
import { parseExtendedBioFile, sniffFileName, isExtendedFormat } from "../utils/bioConverters.js";
import { parseAb1Buffer } from "../utils/sangerUtils.js";
import { scanCutsitesPacked, fastScanOrfs } from "../utils/largeDnaUtils.js";

function normalizeWorkerText(raw) {
  if (typeof raw !== "string") return "";
  const noBom = raw.replace(/^\uFEFF+/, "");
  return noBom.includes("\r") ? noBom.replace(/\r\n|\r/g, "\n") : noBom;
}

self.onmessage = async (event) => {
  const { id, mode, fileName, isBinary, buffer, text, rawSequenceData, sequence, circular, minOrfBp } =
    event.data || {};
  try {
    if (mode === "analyze_large") {
      self.postMessage({
        id,
        type: "progress",
        percent: 35,
        detail: "Scanning restriction cutsites in Web Worker...",
      });
      const enzymes = Object.values(defaultEnzymesByName || {});
      const packedCutsites = scanCutsitesPacked(sequence || "", Boolean(circular), enzymes);
      self.postMessage({
        id,
        type: "progress",
        percent: 78,
        detail: `Indexed ${packedCutsites.siteCount.toLocaleString()} cutsites; scanning ORFs...`,
      });
      const orfs = fastScanOrfs(sequence || "", Boolean(circular), minOrfBp || 300);
      const transfers = [];
      if (packedCutsites.buffer?.byteLength) transfers.push(packedCutsites.buffer);
      if (packedCutsites.blocksBuffer?.byteLength) transfers.push(packedCutsites.blocksBuffer);
      self.postMessage(
        {
          id,
          type: "done",
          sequenceData: { packedCutsites, orfs },
        },
        transfers
      );
      return;
    }

    if (mode === "tidy") {
      self.postMessage({ id, type: "progress", percent: 55, detail: "Normalizing sequence annotations..." });
      const tidied = rawSequenceData ? tidyUpSequenceData(rawSequenceData) : null;
      self.postMessage({ id, type: "done", sequenceData: tidied });
      return;
    }

    let parsedSequence = null;

    if (isBinary) {
      self.postMessage({ id, type: "progress", percent: 40, detail: "Decoding binary sequence record..." });
      const lowerName = String(fileName || "").toLowerCase();
      if (lowerName.endsWith(".ab1") || lowerName.endsWith(".abi")) {
        try {
          parsedSequence = parseAb1Buffer(buffer, fileName);
        } catch (abErr) {
          console.warn("Spec AB1 parser fallback to anyToJson:", abErr);
        }
      }
      if (!parsedSequence) {
        const blob = typeof File !== "undefined"
          ? new File([buffer], fileName)
          : new Blob([buffer]);
        const parsedResult = await anyToJson(blob, { fileName });
        if (parsedResult && parsedResult.length > 0 && parsedResult[0].parsedSequence) {
          parsedSequence = parsedResult[0].parsedSequence;
        }
      }
    } else {
      const content = normalizeWorkerText(typeof text === "string" ? text : "");
      if (isExtendedFormat(fileName, content)) {
        self.postMessage({ id, type: "progress", percent: 45, detail: "Parsing extended bio-format tracks..." });
        const extParsed = await parseExtendedBioFile(fileName, content);
        if (extParsed) {
          self.postMessage({ id, type: "done", sequenceData: extParsed });
          return;
        }
      }

      self.postMessage({ id, type: "progress", percent: 42, detail: "Parsing sequence & feature table..." });
      const effectiveName = sniffFileName(fileName, content);
      const parsedResult = await anyToJson(content, { fileName: effectiveName });
      if (parsedResult && parsedResult.length > 0 && parsedResult[0].parsedSequence) {
        parsedSequence = parsedResult[0].parsedSequence;
      }
    }

    if (!parsedSequence) {
      self.postMessage({ id, type: "done", sequenceData: null });
      return;
    }

    if (!parsedSequence.name) {
      parsedSequence.name = String(fileName || "Sequence").replace(/\.[^/.]+$/, "");
    }

    self.postMessage({
      id,
      type: "progress",
      percent: 65,
      detail: `Validating ${parsedSequence.sequence?.length?.toLocaleString() || ""} bp & features...`,
    });
    const cleaned = tidyUpSequenceData(parsedSequence);
    self.postMessage({ id, type: "done", sequenceData: cleaned });
  } catch (err) {
    self.postMessage({
      id,
      type: "error",
      error: String(err?.message || err || "Sequence parsing error"),
    });
  }
};
