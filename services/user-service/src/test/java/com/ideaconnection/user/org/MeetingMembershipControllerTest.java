package com.ideaconnection.user.org;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.ideaconnection.common.error.ApiException;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class MeetingMembershipControllerTest {
  private final OrganizationService organizations = mock(OrganizationService.class);

  @Test
  void rejectsMissingConfiguration() {
    var controller = new MeetingMembershipController(organizations, "");
    assertThrows(ApiException.class, () -> controller.membership(7L, "member", ""));
    verifyNoInteractions(organizations);
  }

  @Test
  void rejectsWrongToken() {
    var controller = new MeetingMembershipController(organizations, "secret");
    assertThrows(ApiException.class, () -> controller.membership(7L, "member", "wrong"));
    verifyNoInteractions(organizations);
  }

  @Test
  void returnsMembershipAndRole() {
    when(organizations.membership(7L, "member")).thenReturn(Optional.of(OrganizationRole.OWNER));
    var controller = new MeetingMembershipController(organizations, "secret");
    assertEquals(
        new MembershipResponse(true, OrganizationRole.OWNER),
        controller.membership(7L, "member", "secret"));
  }

  @Test
  void reportsRemovedMember() {
    when(organizations.membership(7L, "removed")).thenReturn(Optional.empty());
    var controller = new MeetingMembershipController(organizations, "secret");
    assertEquals(
        new MembershipResponse(false, null), controller.membership(7L, "removed", "secret"));
  }
}
