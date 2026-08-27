package com.example.logmonitor.observability;

import com.example.logmonitor.auth.application.JwtService;
import com.example.logmonitor.auth.domain.Role;
import com.example.logmonitor.auth.domain.UserRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.Map;
import java.util.Objects;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Local-only control for measuring queue behavior when MongoDB writes become slow.
 *
 * <p>This controller is deliberately absent outside the local profile. It changes only the
 * process-local persistence delay and never changes MongoDB server configuration.
 */
@RestController
@Profile("local")
@RequestMapping("/api/v1/system/test-controls")
public class LocalMongoSlowdownController {

    private final MongoSlowdownControl slowdownControl;
    private final UserRepository userRepository;

    public LocalMongoSlowdownController(
            MongoSlowdownControl slowdownControl, UserRepository userRepository) {
        this.slowdownControl = slowdownControl;
        this.userRepository = userRepository;
    }

    public record SlowdownRequest(@Min(0) @Max(30_000) long delayMs) {}

    @PostMapping("/mongodb-slowdown")
    public ResponseEntity<?> setDelay(
            @Valid @RequestBody SlowdownRequest request, Authentication authentication) {
        if (!isOrganizationAdmin(authentication)) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(
                            Map.of(
                                    "success",
                                    false,
                                    "error",
                                    Map.of(
                                            "code",
                                            "FORBIDDEN",
                                            "message",
                                            "Organization administrator access required")));
        }
        long effectiveDelayMs = slowdownControl.setArtificialInsertDelayMs(request.delayMs());
        return ResponseEntity.ok(Map.of("artificialInsertDelayMs", effectiveDelayMs));
    }

    private boolean isOrganizationAdmin(Authentication authentication) {
        if (authentication == null
                || !authentication.isAuthenticated()
                || !(authentication.getPrincipal() instanceof JwtService.UserPrincipal principal)) {
            return false;
        }
        return userRepository
                .findById(principal.userId())
                .filter(user -> user.isActive())
                .filter(
                        user ->
                                Objects.equals(
                                        principal.organizationId(), user.getOrganizationId()))
                .map(user -> user.getOrganizationRole() == Role.ORGANIZATION_ADMIN)
                .orElse(false);
    }
}
