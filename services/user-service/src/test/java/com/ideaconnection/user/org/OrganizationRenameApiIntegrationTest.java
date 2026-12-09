package com.ideaconnection.user.org;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.ideaconnection.common.test.TestTokens;
import com.ideaconnection.user.AbstractIntegrationTest;
import com.jayway.jsonpath.JsonPath;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@TestPropertySource(properties = "NOTIFICATION_DIRECTORY_TOKEN=directory-test-token")
class OrganizationRenameApiIntegrationTest extends AbstractIntegrationTest {

  private static final String ORGS = "/api/orgs";
  private static final String OWNER =
      TestTokens.bearer("team-owner", Map.of("name", "팀 소유자", "email", "owner@example.test"));
  private static final String OUTSIDER = TestTokens.bearer("outsider", Map.of("name", "외부인"));

  @Autowired private MockMvc mvc;

  @Test
  void organizationNameIsTrimmedAndOnlyTheOwnerCanRename() throws Exception {
    String org = createOrganization();
    mvc.perform(json(patch(org), OUTSIDER, "{\"name\":\"다른 팀\"}"))
        .andExpect(status().isForbidden());
    mvc.perform(json(patch(org), OWNER, "{\"name\":\"  새 조직 이름  \"}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.name").value("새 조직 이름"));
    mvc.perform(get(ORGS).header(HttpHeaders.AUTHORIZATION, OWNER))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items[0].name").value("새 조직 이름"));
  }

  @Test
  void notificationDirectoryRequiresServiceTokenAndDoesNotDiscloseOutsiders() throws Exception {
    String org = createOrganization().substring(ORGS.length() + 1);
    String directory = "/internal/users/orgs/" + org + "/notification-recipients/";
    String tokenHeader = "X-Notification-Token";

    mvc.perform(get(directory + "team-owner")).andExpect(status().isForbidden());
    mvc.perform(get(directory + "team-owner").header(tokenHeader, "invalid"))
        .andExpect(status().isForbidden());
    mvc.perform(get(directory + "team-owner").header(tokenHeader, "directory-test-token"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.member").value(true))
        .andExpect(jsonPath("$.email").value("owner@example.test"));
    mvc.perform(get(directory + "outsider").header(tokenHeader, "directory-test-token"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.member").value(false))
        .andExpect(jsonPath("$.email").doesNotExist());
    mvc.perform(post(directory + "team-owner").header(tokenHeader, "directory-test-token"))
        .andExpect(status().isForbidden());
  }

  private String createOrganization() throws Exception {
    String result =
        mvc.perform(json(post(ORGS), OWNER, "{\"name\":\"T4 실습 조직\"}"))
            .andExpect(status().isCreated())
            .andReturn()
            .getResponse()
            .getContentAsString();
    return ORGS + "/" + JsonPath.<String>read(result, "$.id");
  }

  private static MockHttpServletRequestBuilder json(
      MockHttpServletRequestBuilder request, String token, String body) {
    return request
        .header(HttpHeaders.AUTHORIZATION, token)
        .contentType(MediaType.APPLICATION_JSON)
        .content(body);
  }
}
