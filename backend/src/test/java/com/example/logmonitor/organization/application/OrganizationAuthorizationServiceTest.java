package com.example.logmonitor.organization.application;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.example.logmonitor.auth.application.JwtService;
import com.example.logmonitor.auth.domain.ProjectMembershipRepository;
import com.example.logmonitor.auth.domain.Role;
import com.example.logmonitor.auth.domain.User;
import com.example.logmonitor.auth.domain.UserRepository;
import com.example.logmonitor.organization.domain.Organization;
import com.example.logmonitor.organization.domain.OrganizationRepository;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;

class OrganizationAuthorizationServiceTest {

    private UserRepository userRepository;
    private ProjectMembershipRepository membershipRepository;
    private OrganizationRepository organizationRepository;
    private OrganizationAuthorizationService authorizationService;

    @BeforeEach
    void setUp() {
        userRepository = mock(UserRepository.class);
        membershipRepository = mock(ProjectMembershipRepository.class);
        organizationRepository = mock(OrganizationRepository.class);
        authorizationService =
                new OrganizationAuthorizationService(
                        userRepository, membershipRepository, organizationRepository);
    }

    @Test
    void requiresAnExistingActiveOrganization() {
        User admin = new User("user-1", "admin", "admin@example.test", "hash", "org-1");
        admin.setOrganizationRole(Role.ORGANIZATION_ADMIN);
        JwtService.UserPrincipal principal =
                new JwtService.UserPrincipal("user-1", "admin", "org-1");
        when(userRepository.findById("user-1")).thenReturn(Optional.of(admin));

        var missing =
                authorizationService.authorize(
                        authenticationFor(principal),
                        "org-1",
                        OrganizationAuthorizationService.Permission.READ);
        assertEquals(OrganizationAuthorizationService.Failure.FORBIDDEN, missing.failure());

        Organization inactive = new Organization("org-1", "acme", "Acme");
        inactive.setActive(false);
        when(organizationRepository.findById("org-1")).thenReturn(Optional.of(inactive));
        var disabled =
                authorizationService.authorize(
                        authenticationFor(principal),
                        "org-1",
                        OrganizationAuthorizationService.Permission.READ);
        assertEquals(OrganizationAuthorizationService.Failure.FORBIDDEN, disabled.failure());
    }

    @Test
    void grantsActiveOrganizationAdminOnlyForMatchingUserAndClaim() {
        User admin = new User("user-1", "admin", "admin@example.test", "hash", "org-1");
        admin.setOrganizationRole(Role.ORGANIZATION_ADMIN);
        when(organizationRepository.findById("org-1"))
                .thenReturn(Optional.of(new Organization("org-1", "acme", "Acme")));
        when(userRepository.findById("user-1")).thenReturn(Optional.of(admin));
        JwtService.UserPrincipal principal =
                new JwtService.UserPrincipal("user-1", "admin", "org-1");

        var decision =
                authorizationService.authorize(
                        authenticationFor(principal),
                        "org-1",
                        OrganizationAuthorizationService.Permission.MANAGE);

        assertTrue(decision.allowed());
    }

    private UsernamePasswordAuthenticationToken authenticationFor(
            JwtService.UserPrincipal principal) {
        return new UsernamePasswordAuthenticationToken(principal, null, List.of());
    }
}
