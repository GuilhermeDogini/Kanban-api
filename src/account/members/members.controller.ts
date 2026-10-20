import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import type { AddMemberResult, ProjectMember } from '@kanban/contract';
import type { AuthUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators';
import { AddMemberDto } from './dto/add-member.dto';
import { UpdateMemberDto } from './dto/update-member.dto';
import { type MemberWithUser, MembersService } from './members.service';

@Controller('projects/:ref/members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('ref') ref: string): Promise<MemberWithUser[]> {
    return this.members.list(user, ref);
  }

  @Post()
  add(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Body() dto: AddMemberDto): Promise<AddMemberResult> {
    return this.members.add(user, ref, dto);
  }

  @Patch(':userId')
  updateRole(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberDto,
  ): Promise<ProjectMember> {
    return this.members.updateRole(user, ref, userId, dto.role);
  }

  @Delete(':userId')
  remove(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Param('userId') userId: string): Promise<{ ok: true }> {
    return this.members.remove(user, ref, userId);
  }
}
