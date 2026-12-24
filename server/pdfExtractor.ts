import { GoogleGenAI, Type } from '@google/genai';
import type {
  EmployeeMaster,
  ExtractedDispatchDocument,
  ExtractedPOItem,
  ExtractedPODocument,
  ItemMaster,
  ProjectMaster,
  VariantMaster,
} from '../src/types/inventory';
import { generateContentWithRetryAndFallback } from './geminiRetry';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function matchProject(projectName: string, projects: ProjectMaster[]): string {
  const query = normalizeText(projectName);
  if (!query) return '';
  let bestId = '';
  let bestScore = 0;
  for (const p of projects) {
    const target = normalizeText(`${p.projectId} ${p.projectName} ${p.location}`);
    if (target.includes(query) || query.includes(normalizeText(p.projectName))) {
      return p.projectId;
    }
    const queryWords = query.split(' ').filter((w) => w.length > 2);
    const hits = queryWords.filter((w) => target.includes(w)).length;
    const score = queryWords.length > 0 ? hits / queryWords.length : 0;
    if (score >= 0.5 && score > bestScore) {
      bestScore = score;
      bestId = p.projectId;
    }
  }
  return bestId;
}

function matchItem(itemName: string, items: ItemMaster[]): { itemId: string; itemCode: string } {
  const query = normalizeText(itemName);
  if (!query) return { itemId: '', itemCode: '' };
  let best: { itemId: string; itemCode: string } = { itemId: '', itemCode: '' };
  let bestScore = 0;

  for (const it of items) {
    const target = normalizeText(`${it.itemCode} ${it.itemName}`);
    if (target.includes(query) || query.includes(normalizeText(it.itemName))) {
      return { itemId: it.itemId, itemCode: it.itemCode };
    }
    const words = query.split(' ').filter((w) => w.length > 2);
    const hits = words.filter((w) => target.includes(w)).length;
    const score = words.length > 0 ? hits / words.length : 0;
    if (score >= 0.45 && score > bestScore) {
      bestScore = score;
      best = { itemId: it.itemId, itemCode: it.itemCode };
    }
  }
  return best;
}

function matchEmployee(
  employeeId: string,
  employeeName: string,
  employees: EmployeeMaster[],
): string {
  const idClean = normalizeText(employeeId);
  const nameClean = normalizeText(employeeName);

  for (const emp of employees) {
    if (idClean && normalizeText(emp.employeeId) === idClean) {
      return emp.employeeId;
    }
  }
  for (const emp of employees) {
    if (nameClean && normalizeText(emp.employeeName).includes(nameClean)) {
      return emp.employeeId;
    }
  }
  return '';
}

function matchVariantForExtractedLine(
  itemId: string,
  line: {
    itemName?: string;
    itemVariant?: string;
    brand?: string;
    size?: string;
    color?: string;
    sleeveType?: string;
    modelSpec?: string;
  },
  variants: VariantMaster[] = [],
): { variantId: string; variantSku: string } {
  if (!itemId || !variants.length) return { variantId: '', variantSku: '' };
  const candidates = variants.filter((v) => v.itemId === itemId && v.activeStatus === 'Active');
  if (!candidates.length) return { variantId: '', variantSku: '' };

  const hintText = normalizeText(
    [
      line.itemVariant,
      line.brand,
      line.size,
      line.color,
      line.sleeveType,
      line.modelSpec,
      line.itemName,
    ]
      .filter(Boolean)
      .join(' '),
  );
  if (!hintText) return { variantId: '', variantSku: '' };

  let bestId = '';
  let bestSku = '';
  let bestScore = 0;

  for (const v of candidates) {
    if (v.variantSku && hintText.includes(normalizeText(v.variantSku))) {
      return { variantId: v.variantId, variantSku: v.variantSku };
    }
    const attrs = [v.brand, v.size, v.color, v.sleeveType, v.modelSpec]
      .map((a) => normalizeText(a))
      .filter(Boolean);
    if (!attrs.length) continue;
    const hits = attrs.filter((a) => hintText.split(' ').includes(a) || hintText.includes(a)).length;
    const score = hits / attrs.length;
    if (hits > 0 && score > bestScore && score >= 0.5) {
      bestScore = score;
      bestId = v.variantId;
      bestSku = v.variantSku;
    }
  }
  return { variantId: bestId, variantSku: bestSku };
}

export async function extractPurchaseOrderPdf(params: {
  fileName: string;
  base64Pdf: string;
  storedFileId: string;
  storedFileUrl: string;
  projects: ProjectMaster[];
  items: ItemMaster[];
  variants?: VariantMaster[];
}): Promise<ExtractedPODocument> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured in environment secrets. Configure GEMINI_API_KEY in Settings > Secrets to enable PDF OCR extraction.',
    );
  }

  const cleanBase64 = params.base64Pdf.includes(',')
    ? params.base64Pdf.split(',')[1]
    : params.base64Pdf;

  const { result: response } = await generateContentWithRetryAndFallback({
    invoke: (model) =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: cleanBase64,
              },
            },
            {
              text:
                'Extract all Purchase Order header details and line items from this PDF (including multi-page or scanned pages). ' +
                'Do NOT guess or invent unreadable values; leave unreadable fields empty and list specific uncertainty warnings in warnings[]. ' +
                'Use YYYY-MM-DD format for dates if legible.',
            },
          ],
        },
        config: {
          systemInstruction:
            'You are a meticulous procurement document OCR extractor for Magic Bus India Foundation. Extract exact numbers and line items without hallucinating missing data.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              poNumber: { type: Type.STRING },
              poCreatedDate: { type: Type.STRING },
              vendorName: { type: Type.STRING },
              vendorAddress: { type: Type.STRING },
              projectName: { type: Type.STRING },
              funderName: { type: Type.STRING },
              department: { type: Type.STRING },
              projectPeriod: { type: Type.STRING },
              budgetLine: { type: Type.STRING },
              placeOfDelivery: { type: Type.STRING },
              overallConfidence: { type: Type.STRING, description: 'High, Medium, or Low' },
              warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    lineNumber: { type: Type.INTEGER },
                    itemName: { type: Type.STRING },
                    itemVariant: { type: Type.STRING },
                    brand: { type: Type.STRING },
                    size: { type: Type.STRING },
                    color: { type: Type.STRING },
                    sleeveType: { type: Type.STRING },
                    modelSpec: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    unit: { type: Type.STRING },
                    unitPrice: { type: Type.NUMBER },
                    gstRate: { type: Type.NUMBER },
                    gstAmount: { type: Type.NUMBER },
                    lineAmount: { type: Type.NUMBER },
                    confidence: { type: Type.STRING, description: 'High, Medium, or Low' },
                    notes: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      }),
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    poNumber?: string;
    poCreatedDate?: string;
    vendorName?: string;
    vendorAddress?: string;
    projectName?: string;
    funderName?: string;
    department?: string;
    projectPeriod?: string;
    budgetLine?: string;
    placeOfDelivery?: string;
    overallConfidence?: 'High' | 'Medium' | 'Low';
    warnings?: string[];
    items?: Array<{
      lineNumber?: number;
      itemName?: string;
      itemVariant?: string;
      brand?: string;
      size?: string;
      color?: string;
      sleeveType?: string;
      modelSpec?: string;
      quantity?: number;
      unit?: string;
      unitPrice?: number;
      gstRate?: number;
      gstAmount?: number;
      lineAmount?: number;
      confidence?: 'High' | 'Medium' | 'Low';
      notes?: string;
    }>;
  };

  const matchedProjectId = matchProject(parsed.projectName || '', params.projects);
  const matchedProject = matchedProjectId
    ? params.projects.find((p) => p.projectId === matchedProjectId)
    : undefined;
  const warnings = [...(parsed.warnings || [])];
  if (!matchedProjectId) {
    warnings.push(
      `Project "${parsed.projectName || 'Unknown'}" did not auto-match Project Master. Select manually before posting.`,
    );
  }

  const mappedItems: ExtractedPOItem[] = (parsed.items || []).map((line, idx) => {
    const matched = matchItem(line.itemName || '', params.items);
    const matchedVar = matchVariantForExtractedLine(matched.itemId, line, params.variants);
    const orderedQty = Number(line.quantity) || 0;
    const unitPrice = Number(line.unitPrice) || 0;
    const gstRate = Number(line.gstRate) || 0;
    const gstAmount = Number(line.gstAmount) || Number(((orderedQty * unitPrice * gstRate) / 100).toFixed(2));
    const lineAmount = Number(line.lineAmount) || Number((orderedQty * unitPrice + gstAmount).toFixed(2));

    if (!matched.itemId) {
      warnings.push(`Line ${line.lineNumber ?? idx + 1} "${line.itemName || 'Unnamed'}" requires manual Item Master mapping.`);
    }

    return {
      lineNumber: line.lineNumber ?? idx + 1,
      itemName: line.itemName || '',
      itemVariant: line.itemVariant || '',
      brand: line.brand || '',
      size: line.size || '',
      color: line.color || '',
      sleeveType: line.sleeveType || '',
      modelSpec: line.modelSpec || '',
      matchedItemId: matched.itemId,
      matchedItemCode: matched.itemCode,
      matchedVariantId: matchedVar.variantId,
      matchedVariantSku: matchedVar.variantSku,
      orderedQuantity: orderedQty,
      receivedQuantity: orderedQty,
      unit: line.unit || 'Nos',
      unitPrice,
      gstRate,
      gstAmount,
      lineAmount,
      confidence: line.confidence || (matched.itemId ? 'High' : 'Medium'),
      notes: line.notes || '',
    };
  });

  return {
    fileName: params.fileName,
    storedFileId: params.storedFileId,
    storedFileUrl: params.storedFileUrl,
    poNumber: parsed.poNumber || '',
    poCreatedDate: parsed.poCreatedDate || '',
    vendorName: parsed.vendorName || '',
    vendorAddress: parsed.vendorAddress || '',
    projectName: matchedProject?.projectName || parsed.projectName || '',
    matchedProjectId,
    funderName: matchedProject?.funderName || parsed.funderName || '',
    department: matchedProject?.department || parsed.department || '',
    projectPeriod: parsed.projectPeriod || '',
    budgetLine: parsed.budgetLine || '',
    placeOfDelivery: matchedProject?.center || matchedProject?.location || parsed.placeOfDelivery || '',
    overallConfidence: parsed.overallConfidence || 'Medium',
    warnings,
    items: mappedItems,
  };
}

export async function extractDispatchPdf(params: {
  fileName: string;
  base64Pdf: string;
  storedFileId: string;
  storedFileUrl: string;
  projects: ProjectMaster[];
  items: ItemMaster[];
  employees: EmployeeMaster[];
  variants?: VariantMaster[];
}): Promise<ExtractedDispatchDocument> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured in environment secrets. Configure GEMINI_API_KEY in Settings > Secrets to enable PDF OCR extraction.',
    );
  }

  const cleanBase64 = params.base64Pdf.includes(',')
    ? params.base64Pdf.split(',')[1]
    : params.base64Pdf;

  const { result: response } = await generateContentWithRetryAndFallback({
    invoke: (model) =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: cleanBase64,
              },
            },
            {
              text:
                'Extract all Materials Dispatch / Requisition details from this PDF (text or scanned, single or multi-page). ' +
                'Separate Required Quantity vs Issued Quantity accurately—do NOT copy Required Quantity into Issued Quantity if Issued Quantity is blank or different. ' +
                'Never guess unreadable text; list uncertainties in warnings[]. Use YYYY-MM-DD format for dates if legible.',
            },
          ],
        },
        config: {
          systemInstruction:
            'You are a logistics and material dispatch document OCR extractor for Magic Bus India Foundation. Preserve exact requested vs issued quantities and approval signatures.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              requisitionNo: { type: Type.STRING },
              requisitionDate: { type: Type.STRING },
              employeeName: { type: Type.STRING },
              employeeId: { type: Type.STRING },
              projectName: { type: Type.STRING },
              supervisor: { type: Type.STRING },
              approvedBy: { type: Type.STRING },
              receivedDate: { type: Type.STRING },
              dispatchDate: { type: Type.STRING },
              signatureInfo: { type: Type.STRING },
              overallConfidence: { type: Type.STRING, description: 'High, Medium, or Low' },
              warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    serialNumber: { type: Type.INTEGER },
                    itemName: { type: Type.STRING },
                    brand: { type: Type.STRING },
                    size: { type: Type.STRING },
                    color: { type: Type.STRING },
                    sleeveType: { type: Type.STRING },
                    modelSpec: { type: Type.STRING },
                    requiredQuantity: { type: Type.NUMBER },
                    issuedQuantity: { type: Type.NUMBER },
                    unit: { type: Type.STRING },
                    confidence: { type: Type.STRING, description: 'High, Medium, or Low' },
                    notes: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      }),
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    requisitionNo?: string;
    requisitionDate?: string;
    employeeName?: string;
    employeeId?: string;
    projectName?: string;
    supervisor?: string;
    approvedBy?: string;
    receivedDate?: string;
    dispatchDate?: string;
    signatureInfo?: string;
    overallConfidence?: 'High' | 'Medium' | 'Low';
    warnings?: string[];
    items?: Array<{
      serialNumber?: number;
      itemName?: string;
      brand?: string;
      size?: string;
      color?: string;
      sleeveType?: string;
      modelSpec?: string;
      requiredQuantity?: number;
      issuedQuantity?: number;
      unit?: string;
      confidence?: 'High' | 'Medium' | 'Low';
      notes?: string;
    }>;
  };

  const matchedProjectId = matchProject(parsed.projectName || '', params.projects);
  const matchedProject = matchedProjectId
    ? params.projects.find((p) => p.projectId === matchedProjectId)
    : undefined;
  const matchedEmployeeId = matchEmployee(
    parsed.employeeId || '',
    parsed.employeeName || '',
    params.employees,
  );
  const warnings = [...(parsed.warnings || [])];

  if (!matchedProjectId) {
    warnings.push(
      `Project "${parsed.projectName || 'Unknown'}" did not auto-match Project Master. Select manually.`,
    );
  }
  if (!matchedEmployeeId) {
    warnings.push(
      `Employee "${parsed.employeeName || parsed.employeeId || 'Unknown'}" did not auto-match Employee Master.`,
    );
  }

  const mappedItems = (parsed.items || []).map((line, idx) => {
    const matched = matchItem(line.itemName || '', params.items);
    const matchedVar = matchVariantForExtractedLine(matched.itemId, line, params.variants);
    if (!matched.itemId) {
      warnings.push(
        `Row ${line.serialNumber ?? idx + 1} "${line.itemName || 'Unnamed'}" requires Item Master matching.`,
      );
    }
    return {
      serialNumber: line.serialNumber ?? idx + 1,
      itemName: line.itemName || '',
      brand: line.brand || '',
      size: line.size || '',
      color: line.color || '',
      sleeveType: line.sleeveType || '',
      modelSpec: line.modelSpec || '',
      matchedItemId: matched.itemId,
      matchedItemCode: matched.itemCode,
      matchedVariantId: matchedVar.variantId,
      matchedVariantSku: matchedVar.variantSku,
      requiredQuantity: Number(line.requiredQuantity) || 0,
      issuedQuantity: Number(line.issuedQuantity) || 0,
      unit: line.unit || 'Nos',
      confidence: line.confidence || (matched.itemId ? 'High' : 'Medium'),
      notes: line.notes || '',
    };
  });

  return {
    fileName: params.fileName,
    storedFileId: params.storedFileId,
    storedFileUrl: params.storedFileUrl,
    requisitionNo: parsed.requisitionNo || '',
    requisitionDate: parsed.requisitionDate || '',
    employeeName: parsed.employeeName || '',
    employeeId: parsed.employeeId || '',
    matchedEmployeeId,
    projectName: matchedProject?.projectName || parsed.projectName || '',
    matchedProjectId,
    supervisor: parsed.supervisor || '',
    approvedBy: parsed.approvedBy || '',
    receivedDate: parsed.receivedDate || '',
    dispatchDate: parsed.dispatchDate || '',
    signatureInfo: parsed.signatureInfo || '',
    overallConfidence: parsed.overallConfidence || 'Medium',
    warnings,
    items: mappedItems,
  };
}
