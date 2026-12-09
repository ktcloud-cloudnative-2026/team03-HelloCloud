package com.ideaconnection.user.org;

import com.ideaconnection.common.error.ApiException;
import com.ideaconnection.user.user.UserProfile;
import com.ideaconnection.user.user.UserProfileRepository;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.*;

@RestController
class NotificationRecipientController {
  static final String PATH = "/internal/users/orgs/{orgId}/notification-recipients/{userId}";
  private final OrganizationService organizations;
  private final UserProfileRepository profiles;
  private final byte[] token;

  NotificationRecipientController(
      OrganizationService organizations,
      UserProfileRepository profiles,
      @Value("${NOTIFICATION_DIRECTORY_TOKEN:}") String token) {
    this.organizations = organizations;
    this.profiles = profiles;
    this.token = token.getBytes(StandardCharsets.UTF_8);
  }

  @GetMapping(PATH)
  Recipient recipient(
      @PathVariable long orgId,
      @PathVariable String userId,
      @RequestHeader(name = "X-Notification-Token", defaultValue = "") String supplied) {
    if (token.length == 0
        || !MessageDigest.isEqual(token, supplied.getBytes(StandardCharsets.UTF_8))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "수신자 조회 권한이 없습니다.");
    }
    if (organizations.membership(orgId, userId).isEmpty()) return new Recipient(false, null);
    return new Recipient(true, profiles.findById(userId).map(UserProfile::getEmail).orElse(null));
  }

  record Recipient(boolean member, String email) {}

  @Configuration
  static class Security {
    @Bean
    @Order(1)
    SecurityFilterChain notificationRecipientEndpoint(HttpSecurity http) throws Exception {
      return http.securityMatcher("/internal/users/orgs/*/notification-recipients/*")
          .csrf(AbstractHttpConfigurer::disable)
          .sessionManagement(
              session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
          .authorizeHttpRequests(requests -> requests.anyRequest().permitAll())
          .build();
    }
  }
}
