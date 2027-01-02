import { describe, expect, it } from 'vitest';
import type { AppConfig } from '../src/server/config.js';
import { linkedinAdsConnector } from '../src/server/connectors/linkedin-ads.js';
import {
  buildLinkedInPostUrl,
  classifyLinkedInPostFormat,
  extractLinkedInImageUrn,
  extractLinkedInPostCaption,
  linkedinOrganicConnector,
} from '../src/server/connectors/linkedin-organic.js';

describe('LinkedIn Organic post content helpers', () => {
  it('builds valid LinkedIn feed update URLs for share and ugcPost URNs', () => {
    expect(buildLinkedInPostUrl('urn:li:share:7132564752928563200')).toBe(
      'https://www.linkedin.com/feed/update/urn:li:share:7132564752928563200/'
    );
    expect(buildLinkedInPostUrl('urn:li:ugcPost:7132402731377438720')).toBe(
      'https://www.linkedin.com/feed/update/urn:li:ugcPost:7132402731377438720/'
    );
    expect(buildLinkedInPostUrl('')).toBe('');
  });

  it('classifies LinkedIn post formats accurately', () => {
    expect(classifyLinkedInPostFormat({ content: { media: { id: 'urn:li:video:123' } } })).toBe('LinkedIn Video');
    expect(classifyLinkedInPostFormat({ content: { media: { id: 'urn:li:document:123' } } })).toBe('LinkedIn Document');
    expect(classifyLinkedInPostFormat({ content: { multiImage: { images: [{ id: 'urn:li:image:1' }] } } })).toBe(
      'LinkedIn Carousel'
    );
    expect(classifyLinkedInPostFormat({ content: { media: { id: 'urn:li:image:123' } } })).toBe('LinkedIn Image');
    expect(classifyLinkedInPostFormat({ content: { article: { title: 'USC News' } } })).toBe('LinkedIn Article');
    expect(classifyLinkedInPostFormat({ content: { poll: { question: 'Which topic?' } } })).toBe('LinkedIn Poll');
    expect(classifyLinkedInPostFormat({ reshareContext: { parent: 'urn:li:share:999' } })).toBe('LinkedIn Repost');
    expect(classifyLinkedInPostFormat({})).toBe('LinkedIn Post');
  });

  it('extracts image URNs and cleans LinkedIn mention/hashtag markup from captions', () => {
    expect(extractLinkedInImageUrn({ content: { media: { id: 'urn:li:image:abc' } } })).toBe('urn:li:image:abc');
    expect(extractLinkedInImageUrn({ content: { multiImage: { images: [{ id: 'urn:li:image:def' }] } } })).toBe(
      'urn:li:image:def'
    );
    expect(extractLinkedInImageUrn({ content: { article: { thumbnail: 'urn:li:image:ghi' } } })).toBe(
      'urn:li:image:ghi'
    );
    expect(extractLinkedInImageUrn({ content: { media: { id: 'urn:li:video:123' } } })).toBeNull();

    const cap = extractLinkedInPostCaption(
      {
        commentary:
          'Proud of @[Keck Medicine of USC](urn:li:organization:899708) advancing {hashtag|\\#|Neuroscience} care!\nRead more.',
      },
      'LinkedIn Post'
    );
    expect(cap).toBe('Proud of Keck Medicine of USC advancing #Neuroscience care! Read more.');
  });

  it('unifies LinkedIn Ads and Organic OAuth scopes when sharing one Client ID to prevent token invalidation ping-pong', () => {
    const sharedConfig = {
      oauth: {
        linkedin: { clientId: 'app_shared_1', clientSecret: 'sec_1' },
        linkedinOrganic: {},
      },
    } as unknown as AppConfig;

    const adsSharedScope = new URL(
      linkedinAdsConnector.getOAuthUrl!({
        config: sharedConfig,
        state: 's1',
        redirectUri: 'https://data.unomarketing.net/api/connections/oauth/linkedin_ads/callback',
      })
    ).searchParams.get('scope');
    const orgSharedScope = new URL(
      linkedinOrganicConnector.getOAuthUrl!({
        config: sharedConfig,
        state: 's2',
        redirectUri: 'https://data.unomarketing.net/api/connections/oauth/linkedin_organic/callback',
      })
    ).searchParams.get('scope');

    expect(adsSharedScope).toBe('r_ads r_ads_reporting rw_organization_admin r_organization_social');
    expect(orgSharedScope).toBe(adsSharedScope);

    const separateConfig = {
      oauth: {
        linkedin: { clientId: 'app_ads_1', clientSecret: 'sec_1' },
        linkedinOrganic: { clientId: 'app_org_2', clientSecret: 'sec_2' },
      },
    } as unknown as AppConfig;

    const adsSepScope = new URL(
      linkedinAdsConnector.getOAuthUrl!({
        config: separateConfig,
        state: 's3',
        redirectUri: 'https://data.unomarketing.net/api/connections/oauth/linkedin_ads/callback',
      })
    ).searchParams.get('scope');
    const orgSepScope = new URL(
      linkedinOrganicConnector.getOAuthUrl!({
        config: separateConfig,
        state: 's4',
        redirectUri: 'https://data.unomarketing.net/api/connections/oauth/linkedin_organic/callback',
      })
    ).searchParams.get('scope');

    expect(adsSepScope).toBe('r_ads r_ads_reporting');
    expect(orgSepScope).toBe('rw_organization_admin r_organization_social');
  });
});
