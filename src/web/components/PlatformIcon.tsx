import React from 'react';
import { CONNECTOR_DEFINITIONS } from '../../shared/connectors';
import type { ConnectorId } from '../../shared/types';

interface Props {
  connectorId: ConnectorId;
  size?: number;
}

export const PlatformIcon: React.FC<Props> = ({ connectorId, size = 32 }) => {
  const def = CONNECTOR_DEFINITIONS[connectorId];
  const bg = def?.color || '#2A211D';
  const iconSize = Math.round(size * 0.56);

  const renderGlyph = () => {
    switch (connectorId) {
      case 'meta_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M4.2 16.5C2.8 14.3 3.4 9.6 5.8 7.5C7.6 5.9 9.7 7.1 12 10.6C14.3 7.1 16.4 5.9 18.2 7.5C20.6 9.6 21.2 14.3 19.8 16.5C18.5 18.5 15.9 18.3 14.1 15.6L12 12.5L9.9 15.6C8.1 18.3 5.5 18.5 4.2 16.5Z"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );
      case 'google_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5.5 18.5L11.8 5.8C12.3 4.8 13.7 4.8 14.2 5.8L19.5 16.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            <circle cx="6.2" cy="17.8" r="2.3" fill="currentColor" />
            <path d="M12.5 13.5L15.4 19" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        );
      case 'ga4':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="14" width="3.8" height="6" rx="1.9" fill="currentColor" opacity="0.85" />
            <rect x="10.1" y="9.5" width="3.8" height="10.5" rx="1.9" fill="currentColor" opacity="0.92" />
            <rect x="16.2" y="4" width="3.8" height="16" rx="1.9" fill="currentColor" />
          </svg>
        );
      case 'tiktok_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M14.5 4V15.2C14.5 17.5 12.6 19.3 10.3 19.3C8.1 19.3 6.3 17.5 6.3 15.3C6.3 13.1 8.1 11.4 10.3 11.4C10.9 11.4 11.4 11.5 11.9 11.7"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
            />
            <path d="M14.5 5.2C15.5 7.4 17.4 8.7 19.5 8.9" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
          </svg>
        );
      case 'linkedin_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="6.5" cy="6.8" r="1.6" fill="currentColor" />
            <path d="M6.5 10.5V18.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M11 18.5V10.5M11 13.4C11.7 11.6 13.2 10.5 15 10.5C17 10.5 18.2 11.8 18.2 14V18.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'linkedin_organic':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3.5" y="4.5" width="17" height="15" rx="3" stroke="currentColor" strokeWidth="2" />
            <path d="M7.5 11.5V16M7.5 8.5H7.51M11.5 16V11.5M11.5 13.4C12 12.1 13 11.5 14.3 11.5C15.7 11.5 16.5 12.4 16.5 13.8V16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'shopify':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 8L7.2 19.2C7.3 19.7 7.7 20 8.2 20H15.8C16.3 20 16.7 19.7 16.8 19.2L18 8H6Z" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" />
            <path d="M9.2 8V6.8C9.2 5.3 10.4 4 12 4C13.6 4 14.8 5.3 14.8 6.8V8" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
            <path d="M13.6 11.5C12.8 10.9 10.9 11 10.7 12.3C10.5 13.7 13.7 13.5 13.5 15.2C13.3 16.5 11.4 16.7 10.4 16" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
          </svg>
        );
      case 'woocommerce':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="5" width="18" height="12.5" rx="3" stroke="currentColor" strokeWidth="2" />
            <path d="M13.5 17.5L16 20.5L16.5 17.5" fill="currentColor" />
            <path d="M6.5 9L8 14L9.8 10.3L11.6 14L13.1 9" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="16.2" cy="11.5" r="1.9" stroke="currentColor" strokeWidth="1.8" />
          </svg>
        );
      case 'stripe':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M15.8 8.3C14.7 7.4 13.2 7 11.8 7C9.6 7 8.3 8.1 8.3 9.6C8.3 12.6 16 11.7 16 15.4C16 17.3 14.2 18.5 11.8 18.5C10.1 18.5 8.6 18 7.5 17.1"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </svg>
        );
      case 'hubspot':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="13.5" cy="12" r="3.4" stroke="currentColor" strokeWidth="2.1" />
            <circle cx="13.5" cy="5.2" r="1.5" fill="currentColor" />
            <circle cx="19" cy="16.5" r="1.5" fill="currentColor" />
            <circle cx="6.2" cy="14.5" r="1.8" fill="currentColor" />
            <path d="M13.5 6.8V8.6M16.2 14.1L17.8 15.5M10.2 13L7.8 13.9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        );
      case 'microsoft_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="4" width="7" height="7" rx="1.4" fill="currentColor" opacity="0.95" />
            <rect x="13" y="4" width="7" height="7" rx="1.4" fill="currentColor" opacity="0.82" />
            <rect x="4" y="13" width="7" height="7" rx="1.4" fill="currentColor" opacity="0.82" />
            <rect x="13" y="13" width="7" height="7" rx="1.4" fill="currentColor" opacity="0.95" />
          </svg>
        );
      case 'google_search_console':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="5.5" stroke="currentColor" strokeWidth="2.2" />
            <path d="M14.8 14.8L19.5 19.5" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
            <path d="M8.5 12L10 10.2L11.3 11.2L13 8.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'klaviyo':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M5 6.5H19L15.4 12L19 17.5H5V6.5Z"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
          </svg>
        );
      case 'salesforce':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M7.5 17.5H16.8C19 17.5 20.5 16 20.5 14C20.5 12.2 19.2 10.8 17.4 10.6C16.9 8.1 14.8 6.5 12.2 6.5C10.1 6.5 8.3 7.7 7.6 9.5C5.3 9.7 3.5 11.5 3.5 13.7C3.5 15.8 5.2 17.5 7.5 17.5Z"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
          </svg>
        );
      case 'sfmc':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M7 15.8H17.2C19.1 15.8 20.5 14.4 20.5 12.6C20.5 11 19.3 9.7 17.7 9.5C17.2 7.3 15.3 5.8 13 5.8C11.1 5.8 9.4 6.9 8.7 8.5C6.5 8.6 4.8 10.3 4.8 12.4C4.8 14.3 5.8 15.8 7 15.8Z"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <path d="M8.5 12L12 14.3L15.5 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="12" cy="19" r="1.1" fill="currentColor" />
            <path d="M8.5 19H10M14 19H15.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        );
      case 'mailchimp':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" stroke="currentColor" strokeWidth="2.1" />
            <path d="M4.5 7.5L12 13L19.5 7.5" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'meta_organic':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="4" width="16" height="16" rx="4.5" stroke="currentColor" strokeWidth="2.1" />
            <circle cx="12" cy="12" r="3.6" stroke="currentColor" strokeWidth="2.1" />
            <circle cx="16.8" cy="7.2" r="1.1" fill="currentColor" />
          </svg>
        );
      case 'callrail':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M6.8 4.8L9.6 4.5C10.2 4.4 10.7 4.8 10.9 5.4L11.7 8.1C11.9 8.7 11.6 9.3 11.1 9.6L9.5 10.5C10.4 12.3 11.7 13.6 13.5 14.5L14.4 12.9C14.7 12.4 15.3 12.1 15.9 12.3L18.6 13.1C19.2 13.3 19.6 13.8 19.5 14.4L19.2 17.2C19.1 18.2 18.2 19 17.2 19C10.5 19 5 13.5 5 6.8C5 5.8 5.8 4.9 6.8 4.8Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
        );
      case 'siteimprove':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="2" />
            <path d="M8.5 12.2L10.9 14.6L15.8 9.7" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'google_business_profile':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4.5 9.5L6.2 5H17.8L19.5 9.5C19.5 11 18.3 12 16.9 12C15.5 12 14.5 11 14.5 9.8C14.5 11 13.4 12 12 12C10.6 12 9.5 11 9.5 9.8C9.5 11 8.5 12 7.1 12C5.7 12 4.5 11 4.5 9.5Z" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
            <path d="M6 12V19H18V12" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M10.2 19V15.5H13.8V19" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          </svg>
        );
      case 'youtube_analytics':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="5.8" width="18" height="12.4" rx="3.4" stroke="currentColor" strokeWidth="2.1" />
            <path d="M10.2 9.4L15.4 12L10.2 14.6V9.4Z" fill="currentColor" />
          </svg>
        );
      case 'pinterest_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M9.5 19.5L11.2 13.2M10.5 14.5C11.2 15.1 12.1 15.4 13.1 15.4C15.8 15.4 17.8 13.3 17.8 10.5C17.8 7.5 15.4 5.2 12.2 5.2C8.8 5.2 6.5 7.4 6.5 10.3C6.5 11.7 7.1 12.8 8 13.3"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );
      case 'snapchat_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 4.8C9.2 4.8 7.5 6.8 7.5 9.6V11.2C6.8 11.4 6.1 11.6 6.1 12.2C6.1 12.8 6.9 13 7.4 13.3C7 14.7 5.7 15.8 4.5 16.3C5.3 16.9 6.6 17.1 7.6 17.3C8 18.2 9.8 18.8 12 18.8C14.2 18.8 16 18.2 16.4 17.3C17.4 17.1 18.7 16.9 19.5 16.3C18.3 15.8 17 14.7 16.6 13.3C17.1 13 17.9 12.8 17.9 12.2C17.9 11.6 17.2 11.4 16.5 11.2V9.6C16.5 6.8 14.8 4.8 12 4.8Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
        );
      case 'reddit_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <ellipse cx="12" cy="13.8" rx="6.8" ry="4.8" stroke="currentColor" strokeWidth="2" />
            <circle cx="9.6" cy="13.4" r="1" fill="currentColor" />
            <circle cx="14.4" cy="13.4" r="1" fill="currentColor" />
            <path d="M10 15.9C10.8 16.5 13.2 16.5 14 15.9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            <path d="M12 9L13.5 5.4L17 6.2" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="18" cy="6.4" r="1.2" fill="currentColor" />
          </svg>
        );
      case 'amazon_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6.5 15.8C9.8 18.2 14.4 18.2 17.8 15.6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M16.2 15L18.4 15.2L17.9 17.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M8.5 12.5V8.8C8.5 7.4 9.7 6.4 11.4 6.4C13.1 6.4 14.3 7.3 14.3 8.8V12.5M14.3 10.1C13.6 9.6 12.6 9.4 11.5 9.4C9.8 9.4 8.5 10.2 8.5 11.3C8.5 12.3 9.6 12.9 11.1 12.9C12.5 12.9 13.7 12.3 14.3 11.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'amazon_dsp':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4" y="4.5" width="16" height="10.2" rx="2.2" stroke="currentColor" strokeWidth="2" />
            <path d="M10.4 7.7L14.4 9.6L10.4 11.5V7.7Z" fill="currentColor" />
            <path d="M6.5 18C9.8 20.1 14.4 20.1 17.8 17.8" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
            <path d="M16.3 17.2L18.3 17.5L17.8 19.4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'apple_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M15.4 12.5C15.4 10.6 16.9 9.6 17 9.5C16.1 8.2 14.7 8 14.2 8C13 7.9 11.9 8.7 11.3 8.7C10.7 8.7 9.8 8 8.8 8C7.5 8 6.3 8.8 5.6 10C4.2 12.4 5.2 16 6.6 18C7.3 19 8.1 20 9.2 20C10.2 20 10.6 19.3 11.8 19.3C13 19.3 13.4 20 14.5 20C15.6 20 16.3 19 17 18C17.8 16.9 18.1 15.8 18.1 15.7C18.1 15.7 15.4 14.7 15.4 12.5Z"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <path d="M13.6 6.2C14.2 5.5 14.6 4.6 14.5 3.6C13.6 3.7 12.6 4.2 12 4.9C11.5 5.5 11.1 6.4 11.2 7.3C12.2 7.4 13.1 6.8 13.6 6.2Z" fill="currentColor" />
          </svg>
        );
      case 'adroll':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="11.5" cy="12" r="5.5" stroke="currentColor" strokeWidth="2.3" />
            <path d="M17 6.5V17.5" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
            <circle cx="11.5" cy="12" r="2" fill="currentColor" />
          </svg>
        );
      case 'stackadapt':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 4.8L19 8.6L12 12.4L5 8.6L12 4.8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            <path d="M5 12.6L12 16.4L19 12.6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M5 16.4L12 20.2L19 16.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case 'chatgpt_ads':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M12 3.8C13.8 3.8 15.3 4.8 16 6.3C17.6 6.4 19.1 7.4 19.7 9C20.4 10.6 20 12.4 18.8 13.6C19.5 15.1 19.2 16.9 18 18.1C16.8 19.3 15 19.7 13.4 19C12.3 20.2 10.5 20.6 8.9 20C7.3 19.3 6.3 17.8 6.2 16.2C4.7 15.5 3.8 14 3.8 12.2C3.8 10.4 4.8 8.9 6.3 8.2C6.4 6.6 7.4 5.1 9 4.5C10 4 11 3.8 12 3.8Z"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <path
              d="M12 8.4L15.1 10.2V13.8L12 15.6L8.9 13.8V10.2L12 8.4Z"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
            />
          </svg>
        );
      case 'google_sheets_source':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="4.5" y="3.5" width="15" height="17" rx="2.2" stroke="currentColor" strokeWidth="1.9" />
            <path d="M4.5 9.5H19.5M4.5 14.5H19.5M10.5 9.5V20.5" stroke="currentColor" strokeWidth="1.7" />
          </svg>
        );
      case 'dv360':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6.5 6.2L18.2 12L6.5 17.8V6.2Z" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" />
            <circle cx="6.5" cy="6.2" r="1.8" fill="currentColor" />
            <circle cx="6.5" cy="17.8" r="1.8" fill="currentColor" />
          </svg>
        );
      case 'the_trade_desk':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.9" />
            <path d="M8.2 9.2H15.8M12 9.2V16.2" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
          </svg>
        );
      case 'tiktok_organic':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M14.2 5.2V14.4C14.2 16.5 12.5 18.2 10.4 18.2C8.3 18.2 6.6 16.5 6.6 14.4C6.6 12.3 8.3 10.6 10.4 10.6C10.9 10.6 11.4 10.7 11.8 10.9"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
            />
            <path d="M14.2 5.2C15 7.2 16.6 8.4 18.6 8.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
          </svg>
        );
      case 'invoca':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M7.2 5.5H10L11.4 9.2L9.5 10.5C10.4 12.3 11.7 13.6 13.5 14.5L14.8 12.6L18.5 14V16.8C18.5 17.8 17.7 18.5 16.7 18.5C10.8 18.2 5.8 13.2 5.5 7.3C5.5 6.3 6.2 5.5 7.2 5.5Z"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
            />
            <path d="M14.5 5.5C16.7 6 18 7.3 18.5 9.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        );
      case 'calltrackingmetrics':
        return (
          <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M7 6.2H9.6L10.8 9.6L9.1 10.8C9.9 12.4 11.1 13.6 12.7 14.4L13.9 12.7L17.3 13.9V16.5C17.3 17.4 16.6 18 15.7 18C10.4 17.7 6.2 13.5 6 8.2C6 7.1 6.4 6.2 7 6.2Z"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path d="M13.5 9.5V6.5M16 9.5V5M18.5 9.5V7.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        );
      default:
        return <span style={{ fontWeight: 700, fontSize: Math.max(10, Math.round(size * 0.34)) }}>{(def?.shortName || connectorId).slice(0, 2).toUpperCase()}</span>;
    }
  };

  const darkForeground = connectorId === 'mailchimp' || connectorId === 'snapchat_ads';

  return (
    <div
      className="connector-icon"
      style={{
        background: bg,
        color: darkForeground ? '#18181B' : undefined,
        width: size,
        height: size,
        borderRadius: size <= 28 ? 8 : 10,
      }}
      title={def?.name || connectorId}
    >
      {renderGlyph()}
    </div>
  );
};
