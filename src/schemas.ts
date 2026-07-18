import { z } from "zod";

export const OperationalErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const DiagnosticSchema = z.object({
  file: z.string(),
  line: z.number().int().positive(),
  column: z.number().int().positive().optional(),
  rule: z.string(),
  severity: z.enum(["error", "warning", "info"]),
  message: z.string(),
  fixHint: z.string().optional(),
  autoFixable: z.boolean().optional(),
}).strict();

export const ValidationSchema = z.object({
  status: z.enum(["pass", "warning", "fail"]),
  filesScanned: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  warningCount: z.number().int().nonnegative(),
  infoCount: z.number().int().nonnegative(),
  results: z.array(z.object({ file: z.string(), diagnostics: z.array(DiagnosticSchema) }).strict()),
  operationalErrors: z.array(OperationalErrorSchema),
}).strict();

const ChangeSchema = z.object({
  id: z.string(), field: z.string(), before: z.unknown(), after: z.unknown(),
  safe: z.boolean(), description: z.string(),
}).strict();

export const FixDataSchema = z.union([
  z.object({
    file: z.string(), changes: z.array(ChangeSchema), hasUnsafeChanges: z.boolean(),
    contentHash: z.string(), previewHash: z.string(),
  }).strict(),
  z.object({ file: z.string(), applied: z.array(ChangeSchema), postFixDiagnostics: z.array(DiagnosticSchema) }).strict(),
]);

export const DraftDataSchema = z.object({
  id: z.number().int(), title: z.string(), url: z.string(), path: z.string(),
}).strict();

export function envelopeShape<T extends z.ZodType>(data: T) {
  return {
    ok: z.boolean(),
    data: data.optional(),
    error: OperationalErrorSchema.optional(),
  };
}

export function envelopeSchema<T extends z.ZodType>(data: T) {
  return z.object(envelopeShape(data)).strict().superRefine((value, context) => {
    if (value.ok ? value.data === undefined || value.error !== undefined : value.error === undefined || value.data !== undefined) {
      context.addIssue({ code: "custom", message: "Envelope must contain exactly data or error according to ok" });
    }
  });
}

export const ValidationEnvelopeSchema = envelopeSchema(ValidationSchema);
export const FixEnvelopeSchema = envelopeSchema(FixDataSchema);
export const DraftEnvelopeSchema = envelopeSchema(DraftDataSchema);

export const VALIDATION_RESULT_SHAPE = envelopeShape(ValidationSchema);
export const FIX_RESULT_SHAPE = envelopeShape(FixDataSchema);
export const DRAFT_RESULT_SHAPE = envelopeShape(DraftDataSchema);
