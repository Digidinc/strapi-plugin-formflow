/* SPDX-License-Identifier: LicenseRef-FormFlow-EE — Commercial. See LICENSE-EE. Not covered by MIT. */
import { Box, Flex, Link, LinkButton, Typography } from '@strapi/design-system';
import { useIntl } from 'react-intl';

import { SectionHeading } from '../../components/shared';
import { getTranslation } from '../../utils/getTranslation';
import { useLicense } from '../hooks/useLicense';
import { supportChannels } from '../license-state';

const SUPPORT_EMAIL = 'info@digid.ca';
const ISSUES_URL = 'https://github.com/Digidinc/strapi-plugin-formflow/issues';
const DOCS_URL = 'https://github.com/Digidinc/strapi-plugin-formflow#readme';
const TERMS_URL = 'https://formflow.digid.ca/terms#support';

const PLAN_NAMES = {
  free: { id: getTranslation('settings.support.plan.free'), defaultMessage: 'Free' },
  pro: { id: getTranslation('settings.support.plan.pro'), defaultMessage: 'Pro' },
  business: {
    id: getTranslation('settings.support.plan.business'),
    defaultMessage: 'Business or Agency',
  },
} as const;

/** Support options by plan, matching Terms section 9. Plain links only: no tracking. */
export const SupportSettings = () => {
  const { formatMessage } = useIntl();
  const { resolution, tier, state, graceUntil, isRefreshing, error } = useLicense();
  const channels = supportChannels({
    resolution,
    tier: tier(),
    state: state(),
    graceUntil: graceUntil(),
    isRefreshing,
    error,
  });
  const email = <Link href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</Link>;

  return (
    <Box background="neutral0" hasRadius borderColor="neutral200" padding={6} shadow="tableShadow">
      <Flex direction="column" alignItems="stretch" gap={4}>
        <SectionHeading
          title={formatMessage({
            id: getTranslation('settings.support.title'),
            defaultMessage: 'Help and support',
          })}
          description={
            // One channel means the plan is known (verified, or in a live grace period).
            channels.length === 1
              ? formatMessage(
                  {
                    id: getTranslation('settings.support.plan'),
                    defaultMessage: 'Your plan: {plan}.',
                  },
                  { plan: formatMessage(PLAN_NAMES[tier()]) }
                )
              : formatMessage({
                  id: getTranslation('settings.support.byPlan'),
                  defaultMessage: 'Support options by plan.',
                })
          }
        />
        {channels.includes('priority') ? (
          <Flex direction="column" alignItems="stretch" gap={1}>
            <Typography variant="omega" fontWeight="bold" tag="h3">
              {formatMessage({
                id: getTranslation('settings.support.priority.title'),
                defaultMessage: 'Priority email support (Business and Agency)',
              })}
            </Typography>
            <Typography variant="omega" textColor="neutral600">
              {formatMessage(
                {
                  id: getTranslation('settings.support.priority.body'),
                  defaultMessage:
                    'Email {email}. We aim to send a first reply within 2 business days of receiving your message. Business days are Monday to Friday, 9 a.m. to 5 p.m. Eastern Time (Toronto), excluding Ontario public holidays; a message received after 5 p.m. or on a weekend or holiday counts as received on the next business day. This is a target for the first reply, not a guarantee of resolution. Write from the email address on your subscription, or include your license key or order number, so we can confirm your plan.',
                },
                { email }
              )}
            </Typography>
          </Flex>
        ) : null}
        {channels.includes('bestEffort') ? (
          <Flex direction="column" alignItems="stretch" gap={1}>
            <Typography variant="omega" fontWeight="bold" tag="h3">
              {formatMessage({
                id: getTranslation('settings.support.bestEffort.title'),
                defaultMessage: 'Best-effort support (Pro and Free)',
              })}
            </Typography>
            <Typography variant="omega" textColor="neutral600">
              {formatMessage(
                {
                  id: getTranslation('settings.support.bestEffort.body'),
                  defaultMessage:
                    'Open a GitHub issue for bugs and feature requests. Email {email} for licensing, billing and account questions. There is no guaranteed response time.',
                },
                { email }
              )}
            </Typography>
          </Flex>
        ) : null}
        <Flex gap={2} wrap="wrap">
          <LinkButton
            variant="secondary"
            href={ISSUES_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            {formatMessage({
              id: getTranslation('settings.support.issues'),
              defaultMessage: 'GitHub issues',
            })}
          </LinkButton>
          <LinkButton variant="tertiary" href={DOCS_URL} target="_blank" rel="noopener noreferrer">
            {formatMessage({
              id: getTranslation('settings.support.docs'),
              defaultMessage: 'Documentation',
            })}
          </LinkButton>
          <LinkButton variant="tertiary" href={TERMS_URL} target="_blank" rel="noopener noreferrer">
            {formatMessage({
              id: getTranslation('settings.support.terms'),
              defaultMessage: 'Support terms',
            })}
          </LinkButton>
        </Flex>
      </Flex>
    </Box>
  );
};
