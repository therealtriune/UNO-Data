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
      default:
        return <span style={{ fontWeight: 700, fontSize: Math.max(10, Math.round(size * 0.34)) }}>{(def?.shortName || connectorId).slice(0, 2).toUpperCase()}</span>;
    }
  };

  return (
    <div
      className="connector-icon"
      style={{
        background: bg,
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
