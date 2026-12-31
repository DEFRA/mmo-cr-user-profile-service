import convict from 'convict'
import convictFormatWithValidator from 'convict-format-with-validator'

import { convictValidateMongoUri } from '#/common/helpers/convict/validate-mongo-uri.js'
import { convictStrictBoolean } from '#/common/helpers/convict/strict-boolean.js'

convict.addFormat(convictValidateMongoUri)
convict.addFormat(convictStrictBoolean)
convict.addFormats(convictFormatWithValidator)

const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test'
const MAX_ASSISTED_LIFETIME_MINUTES = 240

export const config = convict({
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind',
    format: 'port',
    default: 3001,
    env: 'PORT'
  },
  serviceName: {
    doc: 'Api Service Name',
    format: String,
    default: 'mmo-cr-user-profile-service'
  },
  cdpEnvironment: {
    doc: 'The CDP environment the app is running in. With the addition of "local" for local development',
    format: [
      'local',
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test',
      'prod'
    ],
    default: 'local',
    env: 'ENVIRONMENT'
  },
  log: {
    isEnabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: !isTest,
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: isProduction
        ? ['req.headers.authorization', 'req.headers.cookie', 'res.headers']
        : ['req', 'res', 'responseTime']
    }
  },
  mongo: {
    mongoUrl: {
      doc: 'URI for mongodb',
      format: String,
      default: 'mongodb://127.0.0.1:27017/',
      env: 'MONGO_URI'
    },
    databaseName: {
      doc: 'database for mongodb',
      format: String,
      default: 'mmo-cr-user-profile-service',
      env: 'MONGO_DATABASE'
    },
    mongoOptions: {
      retryWrites: {
        doc: 'Enable Mongo write retries, overrides mongo URI when set.',
        format: Boolean,
        default: null,
        nullable: true,
        env: 'MONGO_RETRY_WRITES'
      },
      readPreference: {
        doc: 'Mongo read preference, overrides mongo URI when set.',
        format: [
          'primary',
          'primaryPreferred',
          'secondary',
          'secondaryPreferred',
          'nearest'
        ],
        default: null,
        nullable: true,
        env: 'MONGO_READ_PREFERENCE'
      }
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy URL',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  auth: {
    bypassTokenVerification: {
      doc: 'TEMPORARY: when true, GET /users/{entraObjectId}/roles and GET /roles-definitions/services/{serviceId} skip bearer token verification. Remove once consumers send tokens.',
      format: Boolean,
      default: false,
      env: 'AUTH_BYPASS_TOKEN_VERIFICATION'
    },
    staffBypassEnabled: {
      doc: 'TEMPORARY, integration testing only: when "true" in a permitted environment (local, dev, test) every staff-only route skips Entra token verification and staff authorisation and grants full administrator access. Never active in any other environment, even if set. Must be exactly "true" or "false".',
      format: 'strict-boolean',
      default: false,
      env: 'STAFF_AUTH_BYPASS_ENABLED'
    }
  },
  entra: {
    userIssuer: {
      doc: 'External ID (end user) token issuer. Falls back to deprecated ENTRA_ISSUER',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_USER_ISSUER'
    },
    userAudience: {
      doc: 'External ID access-token audience. Falls back to deprecated ENTRA_AUDIENCE',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_USER_AUDIENCE'
    },
    userOidcMetadataUrl: {
      doc: 'External ID OIDC discovery URL. Falls back to deprecated ENTRA_OIDC_METADATA_URL',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_USER_OIDC_METADATA_URL'
    },
    deprecatedIssuer: {
      doc: 'Deprecated fallback for ENTRA_USER_ISSUER (one release only)',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_ISSUER'
    },
    deprecatedAudience: {
      doc: 'Deprecated fallback for ENTRA_USER_AUDIENCE (one release only)',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_AUDIENCE'
    },
    deprecatedOidcMetadataUrl: {
      doc: 'Deprecated fallback for ENTRA_USER_OIDC_METADATA_URL (one release only)',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_OIDC_METADATA_URL'
    },
    staffIssuer: {
      doc: 'Workforce Entra ID issuer. All three staff values must be set together; none disables staff access',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_STAFF_ISSUER'
    },
    staffAudience: {
      doc: 'Workforce token audience accepted by this service',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_STAFF_AUDIENCE'
    },
    staffOidcMetadataUrl: {
      doc: 'Workforce OIDC discovery URL',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_STAFF_OIDC_METADATA_URL'
    },
    allowedAlgorithms: {
      doc: 'Comma-separated signing-algorithm allow-list shared by both tenants',
      format: String,
      default: 'RS256',
      env: 'ENTRA_ALLOWED_ALGORITHMS'
    },
    userIdClaim: {
      doc: 'Stable principal identifier claim for both tenants (for example oid). Authentication fails closed when unset',
      format: String,
      nullable: true,
      default: null,
      env: 'ENTRA_USER_ID_CLAIM'
    },
    requestTimeoutMs: {
      doc: 'Metadata/JWKS request timeout in milliseconds',
      format: 'nat',
      default: 2000,
      env: 'ENTRA_REQUEST_TIMEOUT_MS'
    },
    metadataRefreshIntervalSeconds: {
      doc: 'Per-tenant metadata/JWKS refresh interval in seconds',
      format: 'nat',
      default: 3600,
      env: 'ENTRA_METADATA_REFRESH_INTERVAL_SECONDS'
    },
    serviceAllowedAppIds: {
      doc: 'Comma-separated application (client) ids of service apps allowed to call service-only routes with client-credentials tokens from the staff tenant. Empty disables service access',
      format: String,
      default: '',
      env: 'ENTRA_SERVICE_ALLOWED_APP_IDS'
    },
    minimumRefreshIntervalSeconds: {
      doc: 'Minimum per-tenant refresh interval in seconds',
      format: 'nat',
      default: 60,
      env: 'ENTRA_MINIMUM_REFRESH_INTERVAL_SECONDS'
    }
  },
  audit: {
    retentionYears: {
      doc: 'Minimum audit-event retention in years (to be confirmed against the records policy). Informational for operations: the application never deletes events, so archival or expiry is a platform task',
      format: 'nat',
      default: 7,
      env: 'AUDIT_RETENTION_YEARS'
    }
  },
  assistedAccess: {
    launchUrl: {
      doc: 'Catch Recording client address opened for assisted access; the grant id is added as the grantId query parameter. Assisted access fails closed (503) when unset',
      format: String,
      default: '',
      env: 'ASSISTED_ACCESS_LAUNCH_URL'
    },
    lifetimeMinutes: {
      doc: 'Assisted-access grant lifetime in minutes (1 to 240; the PRD maximum is four hours)',
      format: (value) => {
        if (
          !Number.isInteger(value) ||
          value < 1 ||
          value > MAX_ASSISTED_LIFETIME_MINUTES
        ) {
          throw new TypeError(
            `must be an integer from 1 to ${MAX_ASSISTED_LIFETIME_MINUTES}`
          )
        }
      },
      default: 60,
      env: 'ASSISTED_ACCESS_LIFETIME_MINUTES'
    }
  },
  staff: {
    initialServiceManagers: {
      doc: 'JSON array of { email, displayName } provisioned as Service Managers at startup if absent',
      format: String,
      default: '[]',
      env: 'INITIAL_SERVICE_MANAGERS'
    }
  },
  invitations: {
    expiryDays: {
      doc: 'Number of days an invitation token remains valid',
      format: 'nat',
      default: 7,
      env: 'INVITATION_EXPIRY_DAYS'
    },
    notifier: {
      doc: 'Invitation email provider. "none" fails closed (invitations are recorded as failed); "log" only logs that a send was requested and is for local development',
      format: ['none', 'log'],
      default: 'none',
      env: 'INVITATION_NOTIFIER'
    }
  },
  tracing: {
    header: {
      doc: 'CDP tracing header name',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  }
})

config.validate({ allowed: 'strict' })
