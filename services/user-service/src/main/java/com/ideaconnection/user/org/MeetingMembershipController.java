package com.ideaconnection.user.org;

import com.ideaconnection.common.error.ApiException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.*;

@RestController
class MeetingMembershipController {
  static final String PATH = "/internal/users/orgs/{orgId}/meeting-members/{userId}";
  private final OrganizationService organizations;
  private final byte[] token;

  MeetingMembershipController(
      OrganizationService organizations, @Value("${MEETING_MEMBERSHIP_TOKEN:}") String token) {
    this.organizations = organizations;
    this.token = token.getBytes(StandardCharsets.UTF_8);
  }

  @GetMapping(PATH)
  MembershipResponse membership(
      @PathVariable long orgId,
      @PathVariable String userId,
      @RequestHeader(name = "X-Meeting-Token", defaultValue = "") String supplied) {
    if (token.length == 0
        || !MessageDigest.isEqual(token, supplied.getBytes(StandardCharsets.UTF_8))) {
      throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "회의 소속 조회 권한이 없습니다.");
    }
    return organizations
        .membership(orgId, userId)
        .map(role -> new MembershipResponse(true, role))
        .orElse(new MembershipResponse(false, null));
  }

  @Configuration
  static class Security {
    @Bean
    @Order(2)
    SecurityFilterChain meetingMembershipEndpoint(HttpSecurity http) throws Exception {
      return http.securityMatcher("/internal/users/orgs/*/meeting-members/*")
          .sessionManagement(
              session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
          .authorizeHttpRequests(requests -> requests.anyRequest().permitAll())
          .build();
    }
  }
}
