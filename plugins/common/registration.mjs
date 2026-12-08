// Registration data behind the one-time tokens DSpace e-mails (forgot
// password, registration) or creates after an external login (ORCID without
// an account): dspace-angular's EpersonRegistrationService.searchByToken*.

/** DSpace refuses longer tokens (RegistrationRestRepository.findByToken). */
const TOKEN = /^[\w-]{1,48}$/;

/**
 * The registration for a token, or null when DSpace does not know it.
 * Angular: GET /api/eperson/registrations/search/findByToken?token=<token>
 * (anonymous; the answer is never shared between visitors).
 */
export async function findRegistration(ctx, token) {
  if (!TOKEN.test(token ?? '')) {
    return null;
  }
  const r = await ctx.publicApi.get(`/api/eperson/registrations/search/findByToken?token=${encodeURIComponent(token)}`);
  return r.ok && r.body ? r.body : null;
}
