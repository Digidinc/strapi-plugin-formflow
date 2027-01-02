import {
  Box,
  Flex,
  Typography,
  Field,
  TextInput,
  Textarea,
  SingleSelect,
  SingleSelectOption,
  Checkbox,
  Radio,
  Toggle,
  DatePicker,
  TimePicker,
  DateTimePicker,
  Divider,
} from '@strapi/design-system';

import type { FormField } from '../../utils/api';
import { ratingSteps } from '../../utils/rating-scale';

/**
 * Props for {@link FieldPreview}. Exported because the component is consumed by
 * the builder/editor and the Strapi plugin build emits type definitions for it.
 */
export interface FieldPreviewProps {
  field: FormField;
}

/**
 * Renders the field label + required marker as a native Field.Label.
 */
const PreviewLabel = ({ field }: FieldPreviewProps) => (
  <Field.Label>
    {field.label}
    {field.required ? ' *' : ''}
  </Field.Label>
);

/**
 * FieldPreview renders a realistic, read-only (disabled) preview of a form
 * field using the actual Strapi design-system input that the public form would
 * render. Layout fields (heading/paragraph/divider) render their display
 * representation instead of an input.
 */
export const FieldPreview = ({ field }: FieldPreviewProps) => {
  const placeholder = field.placeholder || '';
  const defaultValue = typeof field.defaultValue === 'string' ? field.defaultValue : '';

  // Layout elements have no input; render their visual representation
  if (field.type === 'heading') {
    const level = (field.attributes?.level as string) || 'h2';
    const variant =
      level === 'h1' ? 'alpha' : level === 'h2' ? 'beta' : level === 'h3' ? 'delta' : 'epsilon';
    return (
      <Typography variant={variant} fontWeight="bold" tag={level as 'h1' | 'h2' | 'h3' | 'h4'}>
        {field.label}
      </Typography>
    );
  }

  if (field.type === 'paragraph') {
    return (
      <Typography textColor="neutral700">
        {(field.attributes?.content as string) || field.label}
      </Typography>
    );
  }

  if (field.type === 'divider') {
    return <Divider />;
  }

  // Hidden fields are not rendered to end users; show a muted note
  if (field.type === 'hidden') {
    return (
      <Field.Root name={field.name}>
        <PreviewLabel field={field} />
        <Box
          padding={2}
          paddingLeft={3}
          paddingRight={3}
          background="neutral100"
          hasRadius
          borderColor="neutral200"
          borderStyle="dashed"
          borderWidth="1px"
        >
          <Typography variant="pi" textColor="neutral500">
            Hidden field{defaultValue ? ` = ${defaultValue}` : ''}
          </Typography>
        </Box>
      </Field.Root>
    );
  }

  // Choice fields
  if (field.type === 'select') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <SingleSelect placeholder={placeholder || 'Select...'} value="" disabled>
          {(field.options || []).map((opt) => (
            <SingleSelectOption key={opt.value} value={opt.value}>
              {opt.label}
            </SingleSelectOption>
          ))}
        </SingleSelect>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'radio') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Radio.Group aria-label={field.label}>
          <Flex direction="column" alignItems="flex-start" gap={2} paddingTop={1}>
            {(field.options || []).map((opt) => (
              <Radio.Item key={opt.value} value={opt.value} disabled>
                {opt.label}
              </Radio.Item>
            ))}
          </Flex>
        </Radio.Group>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'checkbox') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Flex direction="column" alignItems="flex-start" gap={2} paddingTop={1}>
          {(field.options || []).map((opt) => (
            <Checkbox key={opt.value} checked={false} disabled>
              {opt.label}
            </Checkbox>
          ))}
        </Flex>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'boolean') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Box>
          <Toggle onLabel="Yes" offLabel="No" checked={false} disabled aria-label={field.label} />
        </Box>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  // Date / time fields
  if (field.type === 'date') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <DatePicker placeholder={placeholder || 'Pick a date'} disabled />
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'time') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <TimePicker disabled />
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'datetime') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <DateTimePicker placeholder={placeholder || 'Pick date & time'} disabled />
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  // Textarea
  if (field.type === 'textarea') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Textarea placeholder={placeholder} value={defaultValue} disabled readOnly />
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  // File — realistic, disabled native file input preview. We surface the
  // configured constraints (accepted types / max size) so the builder can see
  // how the field will behave for end users.
  if (field.type === 'file') {
    const allowedTypesRule = (field.validation || []).find((r) => r?.type === 'allowedTypes');
    const maxSizeRule = (field.validation || []).find((r) => r?.type === 'maxSize');
    const accept =
      typeof allowedTypesRule?.value === 'string' && allowedTypesRule.value.trim()
        ? allowedTypesRule.value
        : undefined;
    const maxSize =
      maxSizeRule?.value !== undefined &&
      maxSizeRule?.value !== null &&
      String(maxSizeRule.value).trim() !== ''
        ? `${maxSizeRule.value}MB`
        : undefined;

    const constraintHints = [
      accept ? `Accepted: ${accept}` : undefined,
      maxSize ? `Max size: ${maxSize}` : undefined,
    ].filter(Boolean);

    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Flex direction="column" alignItems="stretch" gap={1} paddingTop={1}>
          <input
            type="file"
            name={field.name}
            accept={accept}
            disabled
            aria-label={field.label}
            style={{ cursor: 'not-allowed' }}
          />
          {constraintHints.length > 0 ? (
            <Typography variant="pi" textColor="neutral500">
              {constraintHints.join(' · ')}
            </Typography>
          ) : null}
        </Flex>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  // Pro advanced field types — static, disabled placeholders. Real capture
  // (signature pad, rating widget, address autocomplete, etc.) lives in the
  // public form renderer; the builder only needs a recognisable preview.
  if (field.type === 'signature') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Box
          background="neutral100"
          hasRadius
          borderColor="neutral200"
          borderStyle="dashed"
          borderWidth="1px"
          height="96px"
        >
          <Flex height="100%" justifyContent="center" alignItems="center">
            <Typography variant="pi" textColor="neutral500">
              Signature area
            </Typography>
          </Flex>
        </Box>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'rating') {
    // Same scale as the server: 1–10 by default, NPS preset 0–10.
    const steps = ratingSteps(field.validation);
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Flex direction="column" alignItems="flex-start" gap={1} paddingTop={1}>
          <Flex gap={1} wrap="wrap">
            {steps.map((score) => (
              <Box
                key={score}
                hasRadius
                borderColor="neutral200"
                borderStyle="solid"
                borderWidth="1px"
                paddingLeft={2}
                paddingRight={2}
              >
                <Typography variant="pi" textColor="neutral600">
                  {score}
                </Typography>
              </Box>
            ))}
          </Flex>
          <Typography variant="pi" textColor="neutral500">
            {steps.length ? `${steps[0]}–${steps[steps.length - 1]} scale` : 'Empty scale'}
          </Typography>
        </Flex>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'address') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Textarea placeholder="Street, City, State, ZIP, Country" disabled readOnly />
        {field.attributes?.map === true ? (
          <Box marginTop={2} padding={4} background="neutral100" hasRadius textAlign="center">
            <Typography variant="pi" textColor="neutral500">
              Map with a draggable pin — loads when the visitor opens it
            </Typography>
          </Box>
        ) : null}
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'richtext') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Textarea placeholder="Rich text content…" disabled readOnly />
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'calculated') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Box padding={2} paddingLeft={3} paddingRight={3} background="neutral100" hasRadius>
          <Typography variant="pi" textColor="neutral500">
            {typeof field.attributes?.formula === 'string' && field.attributes.formula.trim()
              ? `= ${field.attributes.formula}`
              : 'Calculated field — value sent by your frontend'}
          </Typography>
        </Box>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  if (field.type === 'payment') {
    return (
      <Field.Root name={field.name} hint={field.description || undefined}>
        <PreviewLabel field={field} />
        <Box
          padding={2}
          paddingLeft={3}
          paddingRight={3}
          background="neutral100"
          hasRadius
          borderColor="neutral200"
          borderStyle="dashed"
          borderWidth="1px"
        >
          <Typography variant="pi" textColor="neutral500">
            Stripe payment field
          </Typography>
        </Box>
        {field.description ? <Field.Hint /> : null}
      </Field.Root>
    );
  }

  // Default: text-like inputs (text, email, number, phone, url, password)
  const inputType =
    field.type === 'number'
      ? 'number'
      : field.type === 'email'
        ? 'email'
        : field.type === 'password'
          ? 'password'
          : field.type === 'url'
            ? 'url'
            : field.type === 'phone'
              ? 'tel'
              : 'text';

  return (
    <Field.Root name={field.name} hint={field.description || undefined}>
      <PreviewLabel field={field} />
      <TextInput
        type={inputType}
        placeholder={placeholder}
        value={defaultValue}
        disabled
        readOnly
      />
      {field.description ? <Field.Hint /> : null}
    </Field.Root>
  );
};
