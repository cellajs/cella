// review:unreviewed

import type { AccessScope } from 'shared';

/** OpenID configuration member describing an LTI platform. */
export const ltiPlatformConfigurationMember = 'https://purl.imsglobal.org/spec/lti-platform-configuration';

/** Registration request/response member describing the app as an LTI tool. */
export const ltiToolConfigurationMember = 'https://purl.imsglobal.org/spec/lti-tool-configuration';

/** Canvas-specific LTI registration members (`canvas-lms`). */
export const canvasMembers = {
  courseTabDefaultEnabled: 'https://canvas.instructure.com/lti/course_navigation/default_enabled',
  visibility: 'https://canvas.instructure.com/lti/visibility',
  privacyLevel: 'https://canvas.instructure.com/lti/privacy_level',
  /** Root account domain for the host from which the organization admin registers. */
  accountDomain: 'https://canvas.instructure.com/lti/account_domain',
} as const;

/** LTI 1.3 message claim URIs (LTI Core 1.3, section 5). */
export const ltiClaims = {
  messageType: 'https://purl.imsglobal.org/spec/lti/claim/message_type',
  version: 'https://purl.imsglobal.org/spec/lti/claim/version',
  deploymentId: 'https://purl.imsglobal.org/spec/lti/claim/deployment_id',
  targetLinkUri: 'https://purl.imsglobal.org/spec/lti/claim/target_link_uri',
  resourceLink: 'https://purl.imsglobal.org/spec/lti/claim/resource_link',
  roles: 'https://purl.imsglobal.org/spec/lti/claim/roles',
  context: 'https://purl.imsglobal.org/spec/lti/claim/context',
  toolPlatform: 'https://purl.imsglobal.org/spec/lti/claim/tool_platform',
  launchPresentation: 'https://purl.imsglobal.org/spec/lti/claim/launch_presentation',
  custom: 'https://purl.imsglobal.org/spec/lti/claim/custom',
  /** NRPS 2.0 context membership endpoint claim (section 3.6.1.1). */
  namesRoleService: 'https://purl.imsglobal.org/spec/lti-nrps/claim/namesroleservice',
} as const;

/**
 * Custom parameter, `'true'` on a launch this app starts as a platform before the person opens the tab.
 * An LTI tool that knows it sets nothing up for such a launch; any other ignores it (LTI Core 1.3, section 4.3).
 */
export const ltiPreloadParam = 'preload';

/** Names and Role Provisioning Services 2.0 (NRPS) constants. */
export const ltiNrps = {
  /** OAuth scope requested for reading context memberships (section 3.6.1.2). */
  scope: 'https://purl.imsglobal.org/spec/lti-nrps/scope/contextmembership.readonly',
  /** Internal access scope mapped from the NRPS OAuth scope. */
  accessScope: 'member:read' satisfies AccessScope,
  /** NRPS membership container media type (section 2.1). */
  mediaType: 'application/vnd.ims.lti-nrps.v2.membershipcontainer+json',
  /** Service version specified in the claim and returned by the members endpoint. */
  version: '2.0',
} as const;

/** LIS context type URIs (LTI Core 1.3, appendix A.1). */
export const lisContextTypes = {
  courseTemplate: 'http://purl.imsglobal.org/vocab/lis/v2/course#CourseTemplate',
  courseOffering: 'http://purl.imsglobal.org/vocab/lis/v2/course#CourseOffering',
  courseSection: 'http://purl.imsglobal.org/vocab/lis/v2/course#CourseSection',
  group: 'http://purl.imsglobal.org/vocab/lis/v2/course#Group',
} as const;

const lisContextTypeUris: readonly string[] = Object.values(lisContextTypes);

/** Expands a short LIS context type (`CourseOffering`) to its full URI; returns unknown values unchanged. */
export const lisContextTypeUri = (type: string) => lisContextTypeUris.find((uri) => uri.endsWith(`#${type}`)) ?? type;

/**
 * The LIS context types that are a course: a template, an offering or a section of one, never a group.
 * @public
 */
export const courseTypes: ReadonlySet<string> = new Set([
  lisContextTypes.courseTemplate,
  lisContextTypes.courseOffering,
  lisContextTypes.courseSection,
]);

/** Returns whether a full URI is a LIS course or group context type (excludes Canvas `Account` and `User`). */
export const isLisContextType = (type: string) => lisContextTypeUris.includes(type);

/** LIS context role URIs (LTI Core 1.3, appendix A.2.3); Manager, Member, and Officer are non-core. */
export const lisContextRoles = {
  administrator: 'http://purl.imsglobal.org/vocab/lis/v2/membership#Administrator',
  contentDeveloper: 'http://purl.imsglobal.org/vocab/lis/v2/membership#ContentDeveloper',
  instructor: 'http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor',
  /** A sub-role of Instructor (A.2.3.1); a platform should send its principal role with it. */
  teachingAssistant: 'http://purl.imsglobal.org/vocab/lis/v2/membership/Instructor#TeachingAssistant',
  learner: 'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner',
  mentor: 'http://purl.imsglobal.org/vocab/lis/v2/membership#Mentor',
  manager: 'http://purl.imsglobal.org/vocab/lis/v2/membership#Manager',
  member: 'http://purl.imsglobal.org/vocab/lis/v2/membership#Member',
  officer: 'http://purl.imsglobal.org/vocab/lis/v2/membership#Officer',
} as const;

/**
 * The LIS context roles of a course's staff: Instructor, its teaching assistant sub-role and Administrator.
 * @public
 */
export const staffRoles: ReadonlySet<string> = new Set([
  lisContextRoles.instructor,
  lisContextRoles.teachingAssistant,
  lisContextRoles.administrator,
]);

/** LIS institution role URIs (LTI Core 1.3, appendix A.2.2); Administrator through Student are core. */
export const lisInstitutionRoles = {
  administrator: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Administrator',
  faculty: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Faculty',
  guest: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Guest',
  none: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#None',
  other: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Other',
  staff: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Staff',
  student: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Student',
  alumni: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Alumni',
  instructor: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Instructor',
  learner: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Learner',
  member: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Member',
  mentor: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Mentor',
  observer: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#Observer',
  prospectiveStudent: 'http://purl.imsglobal.org/vocab/lis/v2/institution/person#ProspectiveStudent',
} as const;

/** LIS system role URIs (LTI Core 1.3, appendix A.2.1); Administrator and None are core. */
export const lisSystemRoles = {
  administrator: 'http://purl.imsglobal.org/vocab/lis/v2/system/person#Administrator',
  none: 'http://purl.imsglobal.org/vocab/lis/v2/system/person#None',
  accountAdmin: 'http://purl.imsglobal.org/vocab/lis/v2/system/person#AccountAdmin',
  creator: 'http://purl.imsglobal.org/vocab/lis/v2/system/person#Creator',
  sysAdmin: 'http://purl.imsglobal.org/vocab/lis/v2/system/person#SysAdmin',
  sysSupport: 'http://purl.imsglobal.org/vocab/lis/v2/system/person#SysSupport',
  user: 'http://purl.imsglobal.org/vocab/lis/v2/system/person#User',
} as const;

const lisMembership = 'http://purl.imsglobal.org/vocab/lis/v2/membership';

/** Short names for appendix A.2.3 context roles permitted without full URIs. */
const lisContextRoleNames: readonly string[] = Object.values(lisContextRoles)
  .filter((uri) => uri.startsWith(`${lisMembership}#`))
  .map((uri) => uri.slice(lisMembership.length + 1));

/** Returns whether a full URI is an appendix A.2.3 context role or sub-role (A.2.3.1). */
export function isLisContextRole(role: string) {
  const [path, name, ...rest] = role.split('#');
  if (rest.length || !name) return false;
  if (path === lisMembership) return lisContextRoleNames.includes(name);
  return path.startsWith(`${lisMembership}/`) && lisContextRoleNames.includes(path.slice(lisMembership.length + 1));
}

const lisPersonRoles: readonly string[] = [...Object.values(lisInstitutionRoles), ...Object.values(lisSystemRoles)];

/** Returns whether a full URI is a valid LIS system, institution, or context role (including sub-roles). */
export const isLisRole = (role: string) => isLisContextRole(role) || lisPersonRoles.includes(role);

/** Expands a short LIS context role or sub-role name to its full URI; returns other values unchanged. */
export function lisRoleUri(role: string) {
  const [base, subRole, ...rest] = role.split('#');
  if (rest.length || subRole === '' || !lisContextRoleNames.includes(base)) return role;
  return subRole === undefined ? `${lisMembership}#${base}` : `${lisMembership}/${base}#${subRole}`;
}

/** LTI system role URI for platform test users such as student view (LTI Core 1.3, A.2.4). */
export const ltiTestUserRole = 'http://purl.imsglobal.org/vocab/lti/system/person#TestUser';
