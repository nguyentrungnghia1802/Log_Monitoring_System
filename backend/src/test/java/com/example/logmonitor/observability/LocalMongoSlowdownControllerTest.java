package com.example.logmonitor.observability;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.example.logmonitor.auth.application.JwtService;
import com.example.logmonitor.auth.domain.Role;
import com.example.logmonitor.auth.domain.User;
import com.example.logmonitor.auth.domain.UserRepository;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;

@ExtendWith(MockitoExtension.class)
class LocalMongoSlowdownControllerTest {

    @Mock private MongoSlowdownControl slowdownControl;

    @Mock private UserRepository userRepository;

    private LocalMongoSlowdownController controller;
    private Authentication adminAuthentication;
    private User admin;

    @BeforeEach
    void setUp() {
        controller = new LocalMongoSlowdownController(slowdownControl, userRepository);
        admin = new User("user-1", "admin", "admin@example.test", "hash", "org-1");
        admin.setOrganizationRole(Role.ORGANIZATION_ADMIN);
        adminAuthentication =
                new UsernamePasswordAuthenticationToken(
                        new JwtService.UserPrincipal("user-1", "admin", "org-1"), null, List.of());
        when(userRepository.findById("user-1")).thenReturn(Optional.of(admin));
    }

    @Test
    void organizationAdministratorCanSetBoundedInsertDelay() {
        when(slowdownControl.setArtificialInsertDelayMs(250)).thenReturn(250L);

        ResponseEntity<?> response =
                controller.setDelay(
                        new LocalMongoSlowdownController.SlowdownRequest(250), adminAuthentication);

        assertEquals(200, response.getStatusCode().value());
        verify(slowdownControl).setArtificialInsertDelayMs(250);
    }

    @Test
    void nonAdministratorCannotChangeLocalSlowdownControl() {
        admin.setOrganizationRole(Role.PROJECT_OPERATOR);

        ResponseEntity<?> response =
                controller.setDelay(
                        new LocalMongoSlowdownController.SlowdownRequest(250), adminAuthentication);

        assertEquals(403, response.getStatusCode().value());
        verify(slowdownControl, never()).setArtificialInsertDelayMs(250);
    }
}
